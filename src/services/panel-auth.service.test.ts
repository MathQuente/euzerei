import {
  describe,
  it,
  expect,
  vi,
  beforeAll,
  beforeEach,
  afterAll
} from 'vitest'
import fastify, { FastifyInstance } from 'fastify'
import fastifyJwt from '@fastify/jwt'
import { ClientError } from '../errors/client-error'
import { PanelAuthService } from './panel-auth.service'
import { LoginAttemptRecorder } from './login-attempt-recorder'
import { revokedAccessTokenKey } from './auth.service'
import { passwordFingerprint } from '../utils/panel-token'
import type { AdminRepository } from '../repositories/admin.repository'
import type { CacheRepository } from '../repositories/cache.repository'
import type { AuditService } from './audit.service'

const PASSWORD_HASH = '$2b$12$hash-of-the-admin-password'

const authService = { changePasswordFromPanel: vi.fn(), validateUser: vi.fn() }
const adminRepository = { findById: vi.fn() }
const cache = { set: vi.fn() }
const audit = { record: vi.fn() }
const attempts = { create: vi.fn() }
const flush = () => new Promise(resolve => setImmediate(resolve))

let app: FastifyInstance
let service: PanelAuthService

function adminRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'admin-1',
    userName: 'dono',
    email: 'dono@exemplo.com',
    role: 'ADMIN',
    password: PASSWORD_HASH,
    ...overrides
  }
}

beforeAll(async () => {
  app = fastify()
  await app.register(fastifyJwt, {
    secret: 'test-secret-with-more-than-32-characters'
  })
  await app.ready()
  service = new PanelAuthService(
    authService,
    adminRepository as unknown as AdminRepository,
    app.jwt,
    cache as unknown as CacheRepository,
    audit as unknown as AuditService,
    new LoginAttemptRecorder(attempts)
  )
})

beforeEach(() => {
  authService.validateUser.mockReset().mockResolvedValue({
    user: { id: 'admin-1', userName: 'dono' }
  })
  adminRepository.findById.mockReset().mockResolvedValue(adminRow())
  authService.changePasswordFromPanel
    .mockReset()
    .mockResolvedValue({ passwordHash: 'hash-novo', sessionsRevoked: true })
  cache.set.mockReset().mockResolvedValue(undefined)
  audit.record.mockReset().mockResolvedValue(undefined)
  attempts.create.mockReset().mockResolvedValue(undefined)
})

afterAll(async () => {
  await app.close()
})

describe('PanelAuthService.login', () => {
  it('answers with the shape the panel expects and no cookies or refresh token', async () => {
    const result = await service.login('dono@exemplo.com', 'senha', '1.2.3.4')

    expect(Object.keys(result).sort()).toEqual(['token', 'user'])
    expect(result.user).toEqual({
      id: 'admin-1',
      name: 'dono',
      email: 'dono@exemplo.com'
    })
    expect(typeof result.token).toBe('string')
  })

  it('signs a panel token that lasts 8 hours and binds it to the password', async () => {
    const { token } = await service.login(
      'dono@exemplo.com',
      'senha',
      '1.2.3.4'
    )

    const claims = app.jwt.verify<{
      userId: string
      tokenType: string
      pv: string
      iat: number
      exp: number
    }>(token)
    expect(claims.tokenType).toBe('panel')
    expect(claims.userId).toBe('admin-1')
    expect(claims.exp - claims.iat).toBe(8 * 60 * 60)
    expect(claims.pv).toBe(passwordFingerprint(PASSWORD_HASH))
  })

  it('reuses the app login checks with the email, password and ip', async () => {
    await service.login('dono@exemplo.com', 'senha', '1.2.3.4')

    expect(authService.validateUser).toHaveBeenCalledWith(
      'dono@exemplo.com',
      'senha',
      '1.2.3.4'
    )
  })

  it('records the login in the audit log', async () => {
    await service.login('dono@exemplo.com', 'senha', '1.2.3.4')

    expect(audit.record).toHaveBeenCalledWith({
      actorId: 'admin-1',
      action: 'Entrou no painel',
      area: 'SYSTEM',
      target: '@dono',
      ip: '1.2.3.4'
    })
  })

  it('turns a wrong password into 401 with the same message', async () => {
    authService.validateUser.mockRejectedValue(
      new ClientError('Email ou senha incorretos.')
    )

    const error = await service
      .login('dono@exemplo.com', 'errada', '1.2.3.4')
      .catch(e => e)

    expect(error).toBeInstanceOf(ClientError)
    expect(error.statusCode).toBe(401)
    expect(error.message).toBe('Email ou senha incorretos.')
    expect(audit.record).not.toHaveBeenCalled()
  })

  it('gives a non-admin with the right password the same 401 as a wrong password', async () => {
    authService.validateUser.mockRejectedValueOnce(
      new ClientError('Email ou senha incorretos.')
    )
    const wrongPassword = await service
      .login('user@exemplo.com', 'errada', '1.2.3.4')
      .catch(e => e)

    authService.validateUser.mockResolvedValue({
      user: { id: 'user-9', userName: 'comum' }
    })
    adminRepository.findById.mockResolvedValue(
      adminRow({ id: 'user-9', userName: 'comum', role: 'USER' })
    )
    const nonAdmin = await service
      .login('user@exemplo.com', 'certa', '1.2.3.4')
      .catch(e => e)

    expect(nonAdmin.statusCode).toBe(wrongPassword.statusCode)
    expect(nonAdmin.message).toBe(wrongPassword.message)
  })

  it('audits a non-admin trying to enter, without issuing a token', async () => {
    authService.validateUser.mockResolvedValue({
      user: { id: 'user-9', userName: 'comum' }
    })
    adminRepository.findById.mockResolvedValue(
      adminRow({ id: 'user-9', userName: 'comum', role: 'USER' })
    )

    await expect(
      service.login('user@exemplo.com', 'certa', '1.2.3.4')
    ).rejects.toMatchObject({ statusCode: 401 })

    expect(audit.record).toHaveBeenCalledWith({
      actorId: 'user-9',
      action: 'Tentou entrar no painel sem ser admin',
      area: 'SYSTEM',
      target: '@comum',
      result: 'FAILED',
      ip: '1.2.3.4'
    })
  })

  it('lets the app lockout (429) through untouched', async () => {
    authService.validateUser.mockRejectedValue(
      new ClientError(
        'Muitas tentativas de login. Tente novamente mais tarde.',
        429
      )
    )

    await expect(
      service.login('dono@exemplo.com', 'senha', '1.2.3.4')
    ).rejects.toMatchObject({ statusCode: 429 })
  })
})

describe('PanelAuthService.login: login_attempts', () => {
  it('records a SUCCESS from the panel for an admin', async () => {
    await service.login('dono@exemplo.com', 'senha', '1.2.3.4')
    await flush()

    expect(attempts.create).toHaveBeenCalledOnce()
    expect(attempts.create).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'PANEL', outcome: 'SUCCESS' })
    )
  })

  it('a non-admin with the right password counts as a failure, never a success', async () => {
    adminRepository.findById.mockResolvedValue(adminRow({ role: 'USER' }))

    await expect(
      service.login('dono@exemplo.com', 'senha', '1.2.3.4')
    ).rejects.toMatchObject({ statusCode: 401 })
    await flush()

    expect(attempts.create).toHaveBeenCalledOnce()
    expect(attempts.create).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'PANEL', outcome: 'BAD_CREDENTIALS' })
    )
  })

  it('a wrong password and a lockout are recorded with their own outcome', async () => {
    authService.validateUser.mockRejectedValueOnce(new ClientError('x'))
    await expect(
      service.login('dono@exemplo.com', 'errada', '1.2.3.4')
    ).rejects.toMatchObject({ statusCode: 401 })
    authService.validateUser.mockRejectedValueOnce(new ClientError('x', 429))
    await expect(
      service.login('dono@exemplo.com', 'errada', '1.2.3.4')
    ).rejects.toMatchObject({ statusCode: 429 })
    await flush()

    expect(attempts.create.mock.calls.map(call => call[0].outcome)).toEqual([
      'BAD_CREDENTIALS',
      'LOCKED'
    ])
  })

  it('a database failure while recording does not break the login', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    attempts.create.mockRejectedValue(new Error('connection terminated'))

    await expect(
      service.login('dono@exemplo.com', 'senha', '1.2.3.4')
    ).resolves.toHaveProperty('token')
  })
})

describe('PanelAuthService.logout', () => {
  it('revokes the token for its remaining life and audits it', async () => {
    const { token } = await service.login(
      'dono@exemplo.com',
      'senha',
      '1.2.3.4'
    )
    audit.record.mockClear()

    await service.logout(token, 'admin-1', '1.2.3.4')

    const [key, value, ttl] = cache.set.mock.calls[0]
    expect(key).toBe(revokedAccessTokenKey(token))
    expect(value).toBe(true)
    expect(ttl).toBeGreaterThan(8 * 60 * 60 - 5)
    expect(ttl).toBeLessThanOrEqual(8 * 60 * 60)
    expect(audit.record).toHaveBeenCalledWith({
      actorId: 'admin-1',
      action: 'Saiu do painel',
      area: 'SYSTEM',
      ip: '1.2.3.4'
    })
  })

  it('answers 503 when the revocation cannot be stored, instead of pretending it logged out', async () => {
    const { token } = await service.login(
      'dono@exemplo.com',
      'senha',
      '1.2.3.4'
    )
    cache.set.mockRejectedValue(new Error('redis down'))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    await expect(
      service.logout(token, 'admin-1', '1.2.3.4')
    ).rejects.toMatchObject({ statusCode: 503 })
  })

  it('does nothing for a token that is already invalid', async () => {
    await service.logout('not-a-token', 'admin-1', '1.2.3.4')

    expect(cache.set).not.toHaveBeenCalled()
  })
})

describe('PanelAuthService.profile', () => {
  it('returns the admin without the password hash', async () => {
    const profile = await service.profile('admin-1')

    expect(profile).toEqual({
      id: 'admin-1',
      name: 'dono',
      email: 'dono@exemplo.com',
      role: 'ADMIN'
    })
  })

  it('returns null when the account is gone', async () => {
    adminRepository.findById.mockResolvedValue(null)

    await expect(service.profile('admin-1')).resolves.toBeNull()
  })
})

function currentToken() {
  return app.jwt.sign(
    { userId: 'admin-1', tokenType: 'panel', pv: 'antigo' },
    { expiresIn: '90m' }
  )
}

const claimsOf = (token: string) =>
  app.jwt.verify<{
    userId: string
    tokenType: string
    pv: string
    iat: number
    exp: number
  }>(token)

describe('PanelAuthService.changePassword', () => {
  const input = {
    currentPassword: 'senha-atual-1',
    newPassword: 'uma-senha-nova-forte'
  }

  it('answers a token for the new password with the SAME expiry, and audits without secrets', async () => {
    const token = currentToken()

    const result = await service.changePassword(
      token,
      'admin-1',
      input,
      '10.0.0.1'
    )

    const claims = claimsOf(result.token)
    expect(claims).toMatchObject({
      userId: 'admin-1',
      tokenType: 'panel',
      pv: passwordFingerprint('hash-novo')
    })
    expect(Math.abs(claims.exp - claimsOf(token).exp)).toBeLessThanOrEqual(1)
    expect(audit.record).toHaveBeenCalledWith({
      actorId: 'admin-1',
      action: 'Trocou a senha pelo painel',
      area: 'SYSTEM',
      target: '@dono',
      ip: '10.0.0.1'
    })
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain('senha-')
  })

  it('answers no token and audits nothing when the change is refused', async () => {
    authService.changePasswordFromPanel.mockRejectedValue(
      new ClientError('A senha atual está incorreta.')
    )

    await expect(
      service.changePassword(currentToken(), 'admin-1', input, '10.0.0.1')
    ).rejects.toMatchObject({ statusCode: 400 })
    expect(audit.record).not.toHaveBeenCalled()
  })

  it('audits and answers 503 when the sessions could not be revoked', async () => {
    authService.changePasswordFromPanel.mockResolvedValue({
      passwordHash: 'hash-novo',
      sessionsRevoked: false
    })

    await expect(
      service.changePassword(currentToken(), 'admin-1', input, '10.0.0.1')
    ).rejects.toMatchObject({
      statusCode: 503,
      message: expect.stringContaining('A senha foi alterada')
    })
    expect(audit.record).toHaveBeenCalledOnce()
  })
})

describe('PanelAuthService.revokeOtherSessions', () => {
  it('marks only the panel for as long as the token lives and keeps the same expiry', async () => {
    const token = currentToken()

    const result = await service.revokeOtherSessions(
      token,
      'admin-1',
      '10.0.0.1'
    )

    expect(cache.set).toHaveBeenCalledOnce()
    const [key, mark, ttl] = cache.set.mock.calls[0]
    expect(key).toBe('panel-sessions-revoked-at:admin-1')
    expect(ttl).toBe(8 * 60 * 60 + 60)
    const claims = claimsOf(result.token)
    expect(claims.iat).toBeGreaterThanOrEqual(mark as number)
    expect(Math.abs(claims.exp - claimsOf(token).exp)).toBeLessThanOrEqual(1)
    expect(claims.pv).toBe(passwordFingerprint(PASSWORD_HASH))
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'Encerrou as outras sessões do painel'
      })
    )
  })

  it('answers 503 and audits nothing when Redis is down', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    cache.set.mockRejectedValue(new Error('redis down'))

    await expect(
      service.revokeOtherSessions(currentToken(), 'admin-1', '10.0.0.1')
    ).rejects.toMatchObject({ statusCode: 503 })
    expect(audit.record).not.toHaveBeenCalled()
  })
})
