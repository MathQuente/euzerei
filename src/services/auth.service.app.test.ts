import { describe, expect, it, vi } from 'vitest'
import { AuthService } from './auth.service'
import type { AuthRepository } from '../repositories/auth.repository'
import type { CacheRepository } from '../repositories/cache.repository'
import { APP_AUTH_CODE_TTL_SECONDS } from '../utils/app-auth'

const DAY = 86_400_000

function setup(claims: object = {}) {
  const authRepository = {
    findUserByGoogleId: vi
      .fn()
      .mockResolvedValue({ id: 'user-1', suspendedAt: null }),
    findByDiscordId: vi
      .fn()
      .mockResolvedValue({ id: 'user-2', suspendedAt: null }),
    findToken: vi.fn().mockResolvedValue({
      isValid: true,
      expiresAt: new Date(Date.now() + 60_000)
    }),
    saveToken: vi.fn(),
    rotateToken: vi.fn()
  }
  const sign = vi.fn().mockReturnValue('token')
  const cache = { set: vi.fn(), get: vi.fn(), del: vi.fn(), getdel: vi.fn() }
  const service = new AuthService(
    authRepository as unknown as AuthRepository,
    { sign, verify: vi.fn(() => ({ userId: 'user-1', ...claims })) } as never,
    cache as unknown as CacheRepository
  )
  return { service, authRepository, sign, cache }
}

const days = (date: Date) => (date.getTime() - Date.now()) / DAY

describe('AuthService: sessão do app', () => {
  it.each([
    [
      'google',
      { sub: 'g', email: 'a@a.com', name: 'a', picture: '' },
      'user-1'
    ],
    [
      'discord',
      { id: 'd', email: 'a@a.com', username: 'a', avatar: null },
      'user-2'
    ]
  ] as const)(
    '%s: entrega um código de uso único, sem criar sessão',
    async (provider, profile, userId) => {
      const { service, authRepository, cache } = setup()

      const code = await service.authorizeForApp(
        provider,
        profile as never,
        true,
        'challenge'
      )

      expect(code.length).toBeGreaterThan(30)
      expect(authRepository.saveToken).not.toHaveBeenCalled()
      expect(cache.set).toHaveBeenCalledWith(
        expect.not.stringContaining(code),
        { userId, challenge: 'challenge' },
        APP_AUTH_CODE_TTL_SECONDS
      )
    }
  )

  it('login do app dura 90 dias; o do site, 7', async () => {
    const { service, sign } = setup()

    const app = await service.generateTokens('user-1', 'app')
    const web = await service.generateTokens('user-1')

    expect(days(app.expiresAt)).toBeCloseTo(90, 1)
    expect(days(web.expiresAt)).toBeCloseTo(7, 1)
    expect(sign).toHaveBeenCalledWith(
      expect.objectContaining({ tokenType: 'refresh', client: 'app' }),
      { expiresIn: '90d' }
    )
  })

  it('a rotação mantém a duração de quem veio do app', async () => {
    const { service } = setup({ client: 'app' })

    const tokens = await service.refreshTokens('old')

    expect(days(tokens.expiresAt)).toBeCloseTo(90, 1)
  })

  it('a rotação do site continua em 7 dias', async () => {
    const { service } = setup()

    const tokens = await service.refreshTokens('old')

    expect(days(tokens.expiresAt)).toBeCloseTo(7, 1)
  })
})
