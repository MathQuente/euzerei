import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const fake = vi.hoisted(() => {
  const model = (): unknown =>
    new Proxy(function () {}, {
      get: (_target, property) => (property === 'then' ? undefined : model()),
      apply: () => Promise.reject(new Error('no database in tests'))
    })
  class Redis {
    constructor() {
      return new Proxy(this, {
        get: (_target, property) => {
          if (property === 'then') return undefined
          if (property === 'mget') {
            return async (...keys: string[]) => keys.map(() => null)
          }
          return async () => null
        }
      })
    }
  }
  return { model, Redis }
})

vi.mock('ioredis', () => ({ default: fake.Redis, Redis: fake.Redis }))
vi.mock('./database/db', () => ({ prisma: fake.model() }))
vi.mock('bullmq', () => ({
  Queue: class {
    on() {}
  },
  Worker: class {
    on() {}
  }
}))
vi.mock('./utils/hybrid-rate-limit-store', () => ({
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

import { buildApp } from './app'
import { ClientError } from './errors/client-error'
import { AuthService } from './services/auth.service'

interface Operation {
  security: Record<string, string[]>[]
  parameters?: { in: string; name: string }[]
  requestBody?: unknown
}

type Paths = Record<string, Record<string, Operation>>

const BODYLESS = [
  'PATCH /users/psn/',
  'POST /admin/catalog/runs/current/cancel',
  'POST /admin/lists/{id}/dismiss',
  'POST /admin/lists/{id}/hide',
  'POST /admin/lists/{id}/restore',
  'POST /admin/me/sessions/revoke-others',
  'POST /admin/queues/{store}/jobs/{id}/retry',
  'POST /admin/queues/{store}/pause',
  'POST /admin/queues/{store}/resume',
  'POST /admin/reviews/{id}/dismiss',
  'POST /admin/reviews/{id}/hide',
  'POST /admin/reviews/{id}/restore',
  'POST /admin/users/{id}/password-reset',
  'POST /admin/users/{id}/reactivate',
  'POST /admin/users/{id}/resend-verification',
  'POST /admin/users/{id}/suspend',
  'POST /auth/discord/link',
  'POST /auth/email-change/resend',
  'POST /auth/google/link',
  'POST /auth/logout',
  'POST /auth/refresh',
  'POST /auth/resend-verification',
  'POST /follows/{userId}',
  'POST /lists/{listId}/clone',
  'POST /panel/auth/logout',
  'POST /users/image-upload-signature',
  'POST /users/psn/import',
  'POST /users/steam/import',
  'POST /users/steam/openid',
  'POST /users/suggestions/{igdbId}/accept',
  'POST /users/suggestions/{igdbId}/dismiss',
  'POST /users/suggestions/{igdbId}/undo',
  'POST /users/xbox/import',
  'POST /users/xbox/oauth',
  'PUT /lists/{listId}/like',
  'PUT /users/platforms/{igdbId}/{platform}/{console}'
]

function stubEnvironment() {
  vi.stubEnv('SECRET_JWT_KEY', 'a'.repeat(40))
  vi.stubEnv('FRONTEND_URL', 'http://localhost:5173')
  vi.stubEnv('ORIGIN_SECRET', '')
  vi.stubEnv('API_DOCS', '')
  for (const provider of ['GOOGLE', 'DISCORD']) {
    vi.stubEnv(`${provider}_CLIENT_ID`, 'x')
    vi.stubEnv(`${provider}_CLIENT_SECRET`, 'x')
    vi.stubEnv(`${provider}_OAUTH_CALLBACK_URL`, 'http://localhost/callback')
  }
}

describe('OpenAPI document', () => {
  let app: FastifyInstance
  let operations: {
    method: string
    path: string
    name: string
    operation: Operation
  }[]

  const session = () => ({
    accessToken: app.jwt.sign({
      userId: '0b8f6f0e-1111-4222-8333-944455556666',
      tokenType: 'access'
    })
  })

  beforeAll(async () => {
    stubEnvironment()
    for (const level of ['warn', 'error'] as const) {
      vi.spyOn(console, level).mockImplementation(() => {})
    }
    app = await buildApp({ openapi: true })
    await app.ready()
    operations = Object.entries(app.swagger().paths as Paths).flatMap(
      ([path, methods]) =>
        Object.entries(methods).map(([method, operation]) => ({
          method: method.toUpperCase(),
          path,
          name: `${method.toUpperCase()} ${path}`,
          operation
        }))
    )
  })

  afterAll(async () => {
    await app.close()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('matches docs/openapi.json (run `npm run openapi` to update it)', () => {
    const file = readFileSync(
      resolve(__dirname, '../docs/openapi.json'),
      'utf8'
    )

    expect(JSON.parse(JSON.stringify(app.swagger()))).toEqual(JSON.parse(file))
  })

  it('documents every path parameter', () => {
    const missing = operations.filter(({ path, operation }) => {
      const documented =
        operation.parameters?.filter(p => p.in === 'path') ?? []
      return documented.length !== (path.match(/\{/g)?.length ?? 0)
    })

    expect(missing.map(item => item.name)).toEqual([])
  })

  it('documents a body on every write that takes one', () => {
    const withoutBody = operations
      .filter(({ method }) => ['POST', 'PUT', 'PATCH'].includes(method))
      .filter(({ operation }) => !operation.requestBody)
      .map(item => item.name)

    expect(withoutBody.sort()).toEqual(BODYLESS)
  })

  it('answers 401 to a stranger before looking at the input', async () => {
    const guarded = operations.filter(({ operation }) =>
      operation.security.every(entry => Object.keys(entry).length > 0)
    )
    const answeredOtherwise: string[] = []

    for (const { method, path, name, operation } of guarded) {
      if (operation.security.length === 0) continue
      const response = await app.inject({
        method: method as 'GET',
        url: `${path.replace(/\{\w+\}/g, 'zz!')}?page=x&pageIndex=x&days=x`,
        payload: method === 'GET' ? undefined : { value: 'x' }
      })
      if (response.statusCode !== 401) {
        answeredOtherwise.push(`${name} ${response.statusCode}`)
      }
    }

    expect(guarded.length).toBeGreaterThan(100)
    expect(answeredOtherwise).toEqual([])
  })

  it.each([
    ['/auth/google/callback?state=a&state=b'],
    ['/auth/discord/callback?unexpected=1'],
    ['/auth/google?acceptedTerms=a&acceptedTerms=b']
  ])('never rejects the query of %s', async url => {
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(302)
  })

  it('keeps the field errors of an invalid body', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'not-an-email', password: 'x' }
    })

    expect(response.statusCode).toBe(400)
    expect(response.json()).toMatchObject({
      message: 'Invalid input',
      error: { email: [expect.any(String)] }
    })
  })

  it('reports a missing body as a form error', async () => {
    const response = await app.inject({ method: 'POST', url: '/auth/register' })

    expect(response.statusCode).toBe(400)
    expect(response.json().error).toEqual({
      _form: ['Invalid input: expected object, received undefined']
    })
  })

  it('lets a provider be unlinked without a body', async () => {
    const unlink = vi
      .spyOn(AuthService.prototype, 'unlinkProvider')
      .mockRejectedValue(new ClientError('reached the service', 409))

    const response = await app.inject({
      method: 'DELETE',
      url: '/auth/google/link',
      cookies: session()
    })

    expect(response.statusCode).toBe(409)
    expect(unlink).toHaveBeenCalledOnce()
  })

  it('rejects an invalid new address before reaching the service', async () => {
    const change = vi.spyOn(AuthService.prototype, 'requestEmailChange')
    change.mockClear()

    const response = await app.inject({
      method: 'POST',
      url: '/auth/email-change',
      cookies: session(),
      payload: { newEmail: 'nao-e-email' }
    })

    expect(response.statusCode).toBe(400)
    expect(response.json().error).toHaveProperty('newEmail')
    expect(change).not.toHaveBeenCalled()
  })

  it('drops unknown body fields before they reach a service', async () => {
    const change = vi
      .spyOn(AuthService.prototype, 'requestEmailChange')
      .mockRejectedValue(new ClientError('reached the service', 409))

    await app.inject({
      method: 'POST',
      url: '/auth/email-change',
      cookies: session(),
      payload: { newEmail: 'ana@example.com', role: 'ADMIN' }
    })

    expect(change).toHaveBeenCalledOnce()
    expect(JSON.stringify(change.mock.calls[0])).not.toContain('ADMIN')
  })

  it('does not serve the docs page without the flag', async () => {
    const response = await app.inject({ method: 'GET', url: '/docs/json' })

    expect(response.statusCode).toBe(404)
  })
})

describe('docs page', () => {
  afterAll(() => vi.unstubAllEnvs())

  it.each([
    ['development', 200],
    ['production', 404]
  ])('with API_DOCS=true in %s answers %i', async (environment, status) => {
    stubEnvironment()
    vi.stubEnv('API_DOCS', 'true')
    vi.stubEnv('NODE_ENV', environment)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const app = await buildApp()

    const response = await app.inject({ method: 'GET', url: '/docs/json' })

    expect(response.statusCode).toBe(status)
    if (status === 200) {
      expect(response.json().servers).toEqual([{ url: '/' }])
    }
    await app.close()
  })
})
