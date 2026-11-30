import { JWT } from '@fastify/jwt'
import { ClientError } from '../errors/client-error'
import { AdminRepository } from '../repositories/admin.repository'
import { CacheRepository } from '../repositories/cache.repository'
import { AuditService } from './audit.service'
import { AuthService, revokedAccessTokenKey } from './auth.service'
import { PANEL_TOKEN_TTL, passwordFingerprint } from '../utils/panel-token'
import { markPanelSessionsRevoked } from '../utils/session-revocation'
import {
  PANEL_PASSWORD_ACTION,
  PANEL_SESSIONS_ACTION
} from '../utils/audit-actions'
import { logError } from '../utils/respond-unavailable'
import { LoginAttemptRecorder } from './login-attempt-recorder'

const INVALID_CREDENTIALS_MESSAGE = 'Email ou senha incorretos.'
const UNAVAILABLE_MESSAGE =
  'Serviço indisponível no momento. Tente novamente em instantes.'

export class PanelAuthService {
  constructor(
    private authService: Pick<
      AuthService,
      'validateUser' | 'changePasswordFromPanel'
    >,
    private adminRepository: AdminRepository,
    private jwt: JWT,
    private cacheRepository: CacheRepository,
    private auditService: AuditService,
    private loginAttempts: Pick<
      LoginAttemptRecorder,
      'track'
    > = new LoginAttemptRecorder()
  ) {}

  /** O desfecho gravado é o do painel: quem acerta a senha mas não é admin conta como falha. */
  login(email: string, password: string, ip: string) {
    return this.loginAttempts.track('PANEL', email, ip, () =>
      this.authenticate(email, password, ip)
    )
  }

  private async authenticate(email: string, password: string, ip: string) {
    let userId: string
    try {
      const { user } = await this.authService.validateUser(email, password, ip)
      userId = user.id
    } catch (error) {
      if (error instanceof ClientError && error.statusCode === 400) {
        throw new ClientError(INVALID_CREDENTIALS_MESSAGE, 401)
      }
      throw error
    }

    const admin = await this.adminRepository.findById(userId)

    if (!admin || admin.role !== 'ADMIN') {
      await this.auditService.record({
        actorId: admin?.id ?? null,
        action: 'Tentou entrar no painel sem ser admin',
        area: 'SYSTEM',
        target: admin ? `@${admin.userName}` : null,
        result: 'FAILED',
        ip
      })
      throw new ClientError(INVALID_CREDENTIALS_MESSAGE, 401)
    }

    const token = this.jwt.sign(
      {
        userId: admin.id,
        tokenType: 'panel',
        pv: passwordFingerprint(admin.password)
      },
      { expiresIn: PANEL_TOKEN_TTL }
    )

    await this.auditService.record({
      actorId: admin.id,
      action: 'Entrou no painel',
      area: 'SYSTEM',
      target: `@${admin.userName}`,
      ip
    })

    return {
      user: { id: admin.id, name: admin.userName, email: admin.email },
      token
    }
  }

  async logout(token: string, userId: string, ip: string) {
    let ttlSeconds: number
    try {
      const decoded = this.jwt.verify(token) as { exp: number }
      ttlSeconds = decoded.exp - Math.floor(Date.now() / 1000)
    } catch {
      return
    }

    if (ttlSeconds > 0) {
      try {
        await this.cacheRepository.set(
          revokedAccessTokenKey(token),
          true,
          ttlSeconds
        )
      } catch (error) {
        logError('[Panel] token revocation failed at logout', error)
        throw new ClientError(UNAVAILABLE_MESSAGE, 503)
      }
    }

    await this.auditService.record({
      actorId: userId,
      action: 'Saiu do painel',
      area: 'SYSTEM',
      ip
    })
  }

  async changePassword(
    token: string,
    userId: string,
    input: { currentPassword: string; newPassword: string },
    ip: string
  ) {
    const { passwordHash, sessionsRevoked } =
      await this.authService.changePasswordFromPanel(userId, input)

    await this.recordOwnAction(PANEL_PASSWORD_ACTION, userId, ip)

    if (!sessionsRevoked) {
      throw new ClientError(
        'A senha foi alterada, mas não foi possível encerrar todas as sessões. Entre de novo com a senha nova.',
        503
      )
    }

    return { token: this.reissue(token, userId, passwordHash) }
  }

  /** Marca só do painel: as sessões do app continuam. Quem pediu recebe um token novo, posterior à marca. */
  async revokeOtherSessions(token: string, userId: string, ip: string) {
    const admin = await this.adminRepository.findById(userId)
    if (!admin) throw new ClientError('Conta não encontrada.', 404)

    try {
      await markPanelSessionsRevoked(this.cacheRepository, userId)
    } catch (error) {
      logError('[Panel] revoking other sessions failed', error)
      throw new ClientError(UNAVAILABLE_MESSAGE, 503)
    }

    await this.recordOwnAction(PANEL_SESSIONS_ACTION, userId, ip)

    return { token: this.reissue(token, userId, admin.password) }
  }

  /** Token novo com o MESMO vencimento do atual: nenhuma destas ações renova a sessão. */
  private reissue(currentToken: string, userId: string, passwordHash: string) {
    const { exp } = this.jwt.decode(currentToken) as { exp: number }
    const remaining = Math.max(1, exp - Math.floor(Date.now() / 1000))
    return this.jwt.sign(
      { userId, tokenType: 'panel', pv: passwordFingerprint(passwordHash) },
      { expiresIn: `${remaining}s` }
    )
  }

  private async recordOwnAction(action: string, userId: string, ip: string) {
    const admin = await this.adminRepository.findById(userId).catch(() => null)
    await this.auditService.record({
      actorId: userId,
      action,
      area: 'SYSTEM',
      target: admin ? `@${admin.userName}` : null,
      ip
    })
  }

  async profile(userId: string) {
    const admin = await this.adminRepository.findById(userId)
    if (!admin) return null
    return {
      id: admin.id,
      name: admin.userName,
      email: admin.email,
      role: admin.role
    }
  }
}
