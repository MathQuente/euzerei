import crypto from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest'

const store = vi.hoisted(() => new Map<string, string>())

vi.mock('ioredis', () => {
  class Redis {
    constructor() {
      return new Proxy(this, {
        get: (_target, property) => {
          if (property === 'then') return undefined
          if (property === 'get') {
            return async (key: string) => store.get(key) ?? null
          }
          if (property === 'getdel') {
            return async (key: string) => {
              const value = store.get(key) ?? null
              store.delete(key)
              return value
            }
          }
          if (property === 'set') {
            return async (key: string, value: string) => {
              store.set(key, value)
              return 'OK'
            }
          }
          if (property === 'del') {
            return async (key: string) => store.delete(key)
          }
          if (property === 'mget') {
            return async (...keys: string[]) => keys.map(() => null)
          }
          return async () => null
        }
      })
    }
  }
  return { default: Redis, Redis }
})
vi.mock('../database/db', () => ({ prisma: {} }))
vi.mock('bullmq', () => ({
  Queue: class {
    on() {}
  },
  Worker: class {
    on() {}
  }
}))
vi.mock('../utils/hybrid-rate-limit-store', () => ({
  RATE_LIMIT_NAMESPACE: 'rate-limit',
  createHybridRateLimitStore: () =>
    class {
      incr(_key: string, done: (error: null, result: object) => void) {
        done(null, { current: 1, ttl: 1000 })
      }
      child() {
        return this
      }
    }
}))

import { OAuth2Client } from 'google-auth-library'
import { buildApp } from '../app'
import { AuthRepository } from '../repositories/auth.repository'

const verifier = 'v'.repeat(64)
const challenge = crypto
  .createHash('sha256')
  .update(verifier)
  .digest('base64url')

const rsa = () => crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
const googleKey = rsa()
const otherKey = rsa()

/** `iat` e `exp` em `claims` são deslocamentos a partir de agora. */
function idToken(
  claims: Record<string, unknown> = {},
  key = googleKey.privateKey
) {
  const now = Math.floor(Date.now() / 1000)
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url')
  const payload = {
    iss: 'https://accounts.google.com',
    aud: 'x',
    sub: 'google-sub',
    email: 'a@a.com',
    email_verified: true,
    name: 'a',
    ...claims,
    iat: now + Number(claims.iat ?? 0),
    exp: now + Number(claims.exp ?? 3600)
  }
  const data = `${part({ alg: 'RS256', kid: 'k1' })}.${part(payload)}`
  const signature = crypto.sign('RSA-SHA256', Buffer.from(data), key)
  return `${data}.${signature.toString('base64url')}`
}

const certs = vi.spyOn(OAuth2Client.prototype, 'getFederatedSignonCertsAsync')

describe('login do app com Google e Discord', () => {
  let app: FastifyInstance

  beforeAll(async () => {
    vi.stubEnv('SECRET_JWT_KEY', 'a'.repeat(40))
    vi.stubEnv('FRONTEND_URL', 'http://localhost:5173')
    vi.stubEnv('ORIGIN_SECRET', '')
    for (const provider of ['GOOGLE', 'DISCORD']) {
      vi.stubEnv(`${provider}_CLIENT_ID`, 'x')
      vi.stubEnv(`${provider}_CLIENT_SECRET`, 'x')
      vi.stubEnv(`${provider}_OAUTH_CALLBACK_URL`, 'http://localhost/cb')
    }
    vi.spyOn(console, 'error').mockImplementation(() => {})
    certs.mockResolvedValue({
      certs: {
        k1: googleKey.publicKey
          .export({ type: 'spki', format: 'pem' })
          .toString()
      },
      format: 'PEM'
    } as never)
    app = await buildApp()
    await app.ready()
  })

  afterAll(async () => {
    await app.close()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  beforeEach(() => store.clear())

  async function start(provider: string, query: string) {
    const response = await app.inject({
      method: 'GET',
      url: `/auth/${provider}?${query}`
    })
    const location = String(response.headers.location)
    const state = URL.canParse(location)
      ? (new URL(location).searchParams.get('state') ?? '')
      : ''
    return { location, state }
  }

  const storedState = (state: string) =>
    JSON.parse(store.get(`oauth-state:${state}`)!)

  it.each(['google', 'discord'])(
    '%s: guarda o desafio no state quando o pedido vem do app',
    async provider => {
      const { state } = await start(
        provider,
        `client=app&code_challenge=${challenge}&acceptedTerms=true`
      )

      expect(storedState(state)).toEqual({
        acceptedTerms: true,
        appChallenge: challenge
      })
    }
  )

  it('sem client=app o state do site não muda', async () => {
    const { state } = await start('google', `code_challenge=${challenge}`)

    expect(storedState(state)).toEqual({ acceptedTerms: false })
  })

  it('desafio inválido volta para o app com erro, sem ir ao provedor', async () => {
    const { location } = await start('google', 'client=app&code_challenge=abc')

    expect(location).toBe('com.euzerei.app://auth?error=oauth_failed')
  })

  it.each(['google', 'discord'])(
    '%s: cancelar no provedor volta para o app',
    async provider => {
      const { state } = await start(
        provider,
        `client=app&code_challenge=${challenge}`
      )

      const response = await app.inject({
        method: 'GET',
        url: `/auth/${provider}/callback?error=access_denied&state=${state}`
      })

      expect(response.headers.location).toBe(
        'com.euzerei.app://auth?error=access_denied'
      )
    }
  )

  it.each(['google', 'discord'])(
    '%s: cookie de state divergente num fluxo do app volta para o app',
    async provider => {
      const { state } = await start(
        provider,
        `client=app&code_challenge=${challenge}`
      )

      const response = await app.inject({
        method: 'GET',
        url: `/auth/${provider}/callback?code=c&state=${state}`
      })

      expect(response.headers.location).toBe(
        'com.euzerei.app://auth?error=invalid_state'
      )
    }
  )

  it('cancelar no site continua indo para o site', async () => {
    const { state } = await start('google', '')

    const response = await app.inject({
      method: 'GET',
      url: `/auth/google/callback?error=access_denied&state=${state}`
    })

    expect(response.headers.location).toBe(
      'http://localhost:5173/auth?error=access_denied'
    )
  })

  const googleLogin = (idToken: string, acceptedTerms = false) =>
    app.inject({
      method: 'POST',
      url: '/auth/app/google',
      headers: { 'x-client': 'app' },
      payload: { idToken, acceptedTerms }
    })

  const googleUser = {
    id: 'user-1',
    email: 'a@a.com',
    userName: 'a',
    profilePicture: null,
    suspendedAt: null
  }

  it('token válido do Google cria cookies de 90 dias', async () => {
    const find = vi
      .spyOn(AuthRepository.prototype, 'findUserByGoogleId')
      .mockResolvedValue(googleUser as never)
    const saveToken = vi
      .spyOn(AuthRepository.prototype, 'saveToken')
      .mockResolvedValue(undefined)

    const response = await googleLogin(idToken())

    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ user: { id: 'user-1' } })
    expect(find).toHaveBeenCalledWith('google-sub')
    const refresh = response.cookies.find(c => c.name === 'refreshToken')!
    const days = (refresh.expires!.getTime() - Date.now()) / 86_400_000
    expect(days).toBeGreaterThan(89)
    expect(app.jwt.decode(refresh.value)).toMatchObject({ client: 'app' })
    find.mockRestore()
    saveToken.mockRestore()
  })

  it.each([
    ['de outro app', { aud: 'outro-cliente' }],
    ['vencido', { iat: -7200, exp: -3600 }],
    ['de outro emissor', { iss: 'https://exemplo.com' }]
  ])('token %s é recusado sem sessão', async (_name, claims) => {
    const find = vi.spyOn(AuthRepository.prototype, 'findUserByGoogleId')

    const response = await googleLogin(idToken(claims))

    expect(response.statusCode).toBe(401)
    expect(response.cookies).toEqual([])
    expect(find).not.toHaveBeenCalled()
    find.mockRestore()
  })

  it('token assinado por outra chave é recusado', async () => {
    const response = await googleLogin(idToken({}, otherKey.privateKey))

    expect(response.statusCode).toBe(401)
    expect(response.cookies).toEqual([])
  })

  it('falha ao buscar as chaves do Google não é token inválido', async () => {
    certs.mockRejectedValueOnce(
      new Error('Failed to retrieve verification certificates: rede')
    )

    const response = await googleLogin(idToken())

    expect(response.statusCode).toBe(503)
  })

  it.each([
    ['conta nova sem aceite', 'terms_required', null, {}],
    [
      'conta suspensa',
      'account_suspended',
      { ...googleUser, suspendedAt: new Date() },
      {}
    ],
    [
      'e-mail não verificado',
      'email_not_verified',
      null,
      { email_verified: false }
    ]
  ])('%s responde %s', async (_name, code, found, claims) => {
    const find = vi
      .spyOn(AuthRepository.prototype, 'findUserByGoogleId')
      .mockResolvedValue(found as never)
    const byEmail = vi
      .spyOn(AuthRepository.prototype, 'findByEmail')
      .mockResolvedValue(null as never)

    const response = await googleLogin(idToken(claims))

    expect(response.statusCode).toBe(403)
    expect(response.json()).toMatchObject({ code })
    expect(response.cookies).toEqual([])
    find.mockRestore()
    byEmail.mockRestore()
  })

  const storeCode = (code: string) =>
    store.set(
      `app-auth-code:${crypto.createHash('sha256').update(code).digest('hex')}`,
      JSON.stringify({ userId: 'user-1', challenge })
    )

  const exchange = (body: object) =>
    app.inject({
      method: 'POST',
      url: '/auth/app/exchange',
      headers: { 'x-client': 'app' },
      payload: body
    })

  it('troca o código por cookies de 90 dias, uma única vez', async () => {
    const saveToken = vi
      .spyOn(AuthRepository.prototype, 'saveToken')
      .mockResolvedValue(undefined)
    storeCode('code-1')

    const first = await exchange({ code: 'code-1', codeVerifier: verifier })
    const second = await exchange({ code: 'code-1', codeVerifier: verifier })

    expect(first.statusCode).toBe(200)
    expect(first.json()).toEqual({ user: { id: 'user-1' } })
    const refresh = first.cookies.find(c => c.name === 'refreshToken')!
    const days = (refresh.expires!.getTime() - Date.now()) / 86_400_000
    expect(days).toBeGreaterThan(89)
    expect(app.jwt.decode(refresh.value)).toMatchObject({ client: 'app' })
    expect(second.statusCode).toBe(401)
    expect(second.cookies).toEqual([])
    expect(saveToken).toHaveBeenCalledTimes(1)
    saveToken.mockRestore()
  })

  it('verifier errado é recusado e queima o código', async () => {
    const saveToken = vi.spyOn(AuthRepository.prototype, 'saveToken')
    storeCode('code-2')

    const wrong = await exchange({
      code: 'code-2',
      codeVerifier: 'x'.repeat(64)
    })
    const right = await exchange({ code: 'code-2', codeVerifier: verifier })

    expect(wrong.statusCode).toBe(401)
    expect(right.statusCode).toBe(401)
    expect(saveToken).not.toHaveBeenCalled()
    saveToken.mockRestore()
  })

  it('código que não existe ou expirou é recusado', async () => {
    const response = await exchange({ code: 'nada', codeVerifier: verifier })

    expect(response.statusCode).toBe(401)
  })
})
