import { ClientError } from '../errors/client-error'
import type {
  AdminActor,
  SecurityStore
} from '../repositories/admin-security.repository'
import { AuditService } from './audit.service'
import {
  appSettingsReader,
  type AppSettingsReader
} from './app-settings-reader'
import {
  END_SESSION_ACTION,
  RELEASE_BLOCK_ACTION
} from '../utils/audit-actions'
import { withReadLimit } from '../utils/admin-read-limit'
import {
  blockId,
  blockLimit,
  isBlocked,
  shortRef,
  type LoginKey
} from '../utils/admin-security-keys'
import {
  LOGIN_FAILURES_PER_EMAIL,
  LOGIN_FAILURES_PER_IP,
  LOGIN_FAILURES_WINDOW_MINUTES,
  LOGIN_ROUTE_LIMIT,
  MAX_SESSIONS_PER_USER,
  RECENT_AUTH_MINUTES
} from '../utils/admin-security-limits'
import { TERMS_VERSION } from '../utils/terms'
import { createTtlCache } from '../utils/ttl-cache'

export const SECURITY_TTL_MS = 30_000
export const BLOCKS_LIMIT = 50
export const SESSIONS_LIMIT = 10
export const LOGIN_RETENTION_DAYS = 30
export const LOGIN_PURGE_BATCH = 5000
const DAY_MS = 24 * 60 * 60 * 1000
const UNAVAILABLE = 'Não foi possível ler a segurança agora.'

export type SecurityEnv = Record<string, string | undefined>

export function isTrustProxyOn(value: string | undefined): boolean {
  if (!value || value === 'false') return false
  return !(/^\d+$/.test(value) && Number(value) === 0)
}

function describeBlock(key: LoginKey) {
  if (key.kind === 'ip') return `limite de requisições de login (${key.route})`
  return key.kind === 'email-ip'
    ? 'falhas de senha por e-mail e IP'
    : 'falhas de senha por e-mail'
}

function routeOf(key: LoginKey) {
  return key.kind === 'ip' ? key.route : null
}

export class AdminSecurityService {
  private cached = createTtlCache(SECURITY_TTL_MS)

  constructor(
    private store: SecurityStore,
    private env: SecurityEnv = process.env,
    private audit: Pick<AuditService, 'record'> = new AuditService(),
    private settings: Pick<AppSettingsReader, 'get'> = appSettingsReader()
  ) {}

  async releaseBlock(id: string, actor: AdminActor) {
    const expired = () => new ClientError('Esse bloqueio já expirou.', 404)
    const found = await withReadLimit(async () => {
      const { keys, truncated } = await this.store.scanLoginKeys()
      const entry = keys.find(candidate => blockId(candidate.key) === id)
      if (!entry) return { entry: null, truncated }
      const [counter] = await this.store.counters([entry.key])
      return { entry: counter ? entry : null, truncated }
    }, UNAVAILABLE)
    // Uma leitura parcial não prova que o bloqueio sumiu: não diz "já expirou".
    if (!found.entry && found.truncated) {
      throw new ClientError(
        'Leitura parcial do Redis. Atualize a lista e tente de novo.',
        503
      )
    }
    const login = found.entry
    if (!login) throw expired()
    if ((await this.store.deleteKey(login.key)) === 0) throw expired()
    this.cached.clear()

    const handles =
      login.login.kind === 'ip'
        ? new Map<string, string>()
        : await this.store
            .handlesByEmailHash([login.login.emailHash])
            .catch(() => new Map<string, string>())
    await this.audit.record({
      actorId: actor.actorId,
      action: RELEASE_BLOCK_ACTION,
      area: 'USERS',
      target:
        login.login.kind === 'ip'
          ? login.login.ip
          : handles.has(login.login.emailHash)
            ? `@${handles.get(login.login.emailHash)}`
            : shortRef(login.login.emailHash),
      detail: describeBlock(login.login),
      ip: actor.ip
    })
    return { released: true }
  }

  async endSession(id: string, actor: AdminActor, now: Date = new Date()) {
    const handle = await this.store.revokeSession(
      id,
      now,
      actor,
      END_SESSION_ACTION
    )
    if (handle === null) {
      throw new ClientError('A sessão foi renovada. Atualize a lista.', 409)
    }
    this.cached.clear()
    return { ended: true }
  }

  blocks(now: Date = new Date()) {
    return this.cached('blocks', () =>
      withReadLimit(() => this.buildBlocks(now), UNAVAILABLE)
    )
  }

  private async buildBlocks(now: Date) {
    const { keys, truncated } = await this.store.scanLoginKeys()
    const counters = await this.store.counters(keys.map(entry => entry.key))
    const byKey = new Map(keys.map(entry => [entry.key, entry.login]))

    const blocked = counters
      .map(counter => ({ counter, login: byKey.get(counter.key)! }))
      .filter(({ counter, login }) => isBlocked(login, counter.count))
      .sort(
        (a, b) =>
          b.counter.count - a.counter.count ||
          b.counter.pttlMs - a.counter.pttlMs
      )

    const shown = blocked.slice(0, BLOCKS_LIMIT)
    const hashes = [
      ...new Set(
        shown.flatMap(({ login }) =>
          login.kind === 'ip' ? [] : [login.emailHash]
        )
      )
    ]
    const handles = await this.store.handlesByEmailHash(hashes)

    return {
      generatedAt: now.toISOString(),
      total: blocked.length,
      truncated: truncated || blocked.length > BLOCKS_LIMIT,
      items: shown.map(({ counter, login }) => ({
        id: blockId(counter.key),
        kind: login.kind,
        route: routeOf(login),
        target:
          login.kind === 'ip'
            ? login.ip
            : (handles.get(login.emailHash) ?? null),
        ref: login.kind === 'ip' ? null : shortRef(login.emailHash),
        count: counter.count,
        limit: blockLimit(login),
        expiresInSeconds: Math.ceil(counter.pttlMs / 1000)
      }))
    }
  }

  summary(now: Date = new Date()) {
    return this.cached('summary', () =>
      withReadLimit(() => this.buildSummary(now), UNAVAILABLE)
    )
  }

  private async buildSummary(now: Date) {
    const [blocks, sessions, terms, emails, logins] = await Promise.allSettled([
      this.blocks(now),
      this.store.sessionTotals(now),
      this.store.termsPending(TERMS_VERSION),
      this.store.emailsPending(),
      this.logins(now)
    ])
    const value = <T>(result: PromiseSettledResult<T>) =>
      result.status === 'fulfilled' ? result.value : null
    const blockList = value(blocks)
    const sessionTotals = value(sessions)
    const termsPending = value(terms)

    return {
      generatedAt: now.toISOString(),
      blocks: blockList
        ? { active: blockList.total, truncated: blockList.truncated }
        : null,
      sessions: sessionTotals,
      terms:
        termsPending === null
          ? null
          : { version: TERMS_VERSION, pending: termsPending },
      emailsPending: value(emails),
      logins: (() => {
        const attempts = value(logins)
        return attempts
          ? {
              windowHours: attempts.windowHours,
              total: attempts.total,
              failed: attempts.failed,
              historySince: attempts.historySince,
              partial: attempts.partial
            }
          : null
      })()
    }
  }

  logins(now: Date = new Date()) {
    return this.cached('logins', () =>
      withReadLimit(() => this.buildLogins(now), UNAVAILABLE)
    )
  }

  private async buildLogins(now: Date) {
    // A limpeza roda aqui (no máximo a cada 30 s, pelo cache) e nunca atrasa nem derruba a leitura.
    void this.store
      .purgeLoginAttempts(
        new Date(now.getTime() - LOGIN_RETENTION_DAYS * DAY_MS),
        LOGIN_PURGE_BATCH
      )
      .catch(() => undefined)

    const [hours, earliest] = await Promise.all([
      this.store.loginHours(now),
      this.store.loginsEarliest()
    ])
    const windowStart = hours[0]?.hour ?? now
    return {
      generatedAt: now.toISOString(),
      windowHours: hours.length,
      total: hours.reduce((sum, hour) => sum + hour.total, 0),
      failed: hours.reduce((sum, hour) => sum + hour.failed, 0),
      historySince: earliest ? earliest.toISOString() : null,
      partial: earliest === null || earliest > windowStart,
      hours: hours.map(hour => ({
        hour: hour.hour.toISOString(),
        total: hour.total,
        failed: hour.failed
      }))
    }
  }

  sessions(now: Date = new Date()) {
    return this.cached('sessions', () =>
      withReadLimit(() => this.buildSessions(now), UNAVAILABLE)
    )
  }

  private async buildSessions(now: Date) {
    const [totals, rows] = await Promise.all([
      this.store.sessionTotals(now),
      this.store.oldestSessions(now, SESSIONS_LIMIT)
    ])
    return {
      generatedAt: now.toISOString(),
      total: totals.sessions,
      users: totals.users,
      items: rows.map(row => ({
        id: row.id,
        handle: row.handle,
        renewedAt: row.renewedAt.toISOString(),
        expiresAt: row.expiresAt.toISOString()
      }))
    }
  }

  async protections(now: Date = new Date()) {
    const secret = this.env.ORIGIN_SECRET
    const proxy = this.env.TRUST_PROXY
    return {
      generatedAt: now.toISOString(),
      originSecret: { enabled: Boolean(secret) },
      trustProxy: { enabled: isTrustProxyOn(proxy) },
      loginPerMinute: LOGIN_ROUTE_LIMIT,
      loginFailures: {
        perIp: LOGIN_FAILURES_PER_IP,
        perEmail: LOGIN_FAILURES_PER_EMAIL,
        windowMinutes: LOGIN_FAILURES_WINDOW_MINUTES
      },
      commonPasswordsBlocked: true,
      recentAuthMinutes: RECENT_AUTH_MINUTES,
      emailVerificationRequired: await this.settings.get(
        'requireVerifiedEmail'
      ),
      maxSessionsPerUser: MAX_SESSIONS_PER_USER
    }
  }
}
