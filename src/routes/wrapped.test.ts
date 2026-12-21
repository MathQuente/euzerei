import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fastify, { FastifyInstance } from 'fastify'
import {
  serializerCompiler,
  validatorCompiler
} from 'fastify-type-provider-zod'

vi.mock('../database/db', () => ({ prisma: {} }))
vi.mock('../database/redis', () => ({ redis: {} }))
vi.mock('../repositories/cache.repository', () => ({
  CacheRepository: class {
    get = vi.fn().mockResolvedValue(null)
    mget = vi.fn().mockResolvedValue([null, null])
    set = vi.fn()
  }
}))

import { errorHandler } from '../error-handler'
import { Jwt } from '../jwt'
import { WrappedSnapshotRepository } from '../repositories/wrapped-snapshot.repository'
import { WrappedRepository } from '../repositories/wrapped.repository'
import { wrappedRoutes } from './wrapped'

const URL = '/users/me/retrospectiva'

describe('wrapped routes', () => {
  let app: FastifyInstance

  const as = (userId: string) => ({
    accessToken: app.jwt.sign({ userId, tokenType: 'access' })
  })

  const stubRepository = (played: { igdbId: number; at: string }[]) => {
    const playedBetween = vi
      .spyOn(WrappedRepository.prototype, 'playedBetween')
      .mockResolvedValue(
        played.map(p => ({
          igdbId: p.igdbId,
          completedAt: new Date(`${p.at}T00:00:00.000Z`),
          hours: null,
          platforms: ['STEAM']
        }))
      )
    vi.spyOn(WrappedSnapshotRepository.prototype, 'find').mockResolvedValue(
      null
    )
    vi.spyOn(WrappedRepository.prototype, 'games').mockResolvedValue([])
    vi.spyOn(WrappedRepository.prototype, 'ratings').mockResolvedValue([])
    vi.spyOn(WrappedRepository.prototype, 'reviews').mockResolvedValue([])
    return playedBetween
  }

  beforeEach(async () => {
    vi.stubEnv('SECRET_JWT_KEY', 'a'.repeat(40))
    vi.stubEnv('FRONTEND_URL', 'http://localhost:5173')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-20T12:00:00.000Z'))
    app = fastify()
    app.setValidatorCompiler(validatorCompiler)
    app.setSerializerCompiler(serializerCompiler)
    app.setErrorHandler(errorHandler)
    Jwt.initSetup(app)
    await app.register(wrappedRoutes, { prefix: URL })
    await app.ready()
  })

  afterEach(async () => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    await app.close()
  })

  it('exige sessão', async () => {
    expect(
      (await app.inject({ method: 'GET', url: `${URL}/2026` })).statusCode
    ).toBe(401)
  })

  it('devolve só os dados do usuário logado e não deixa o navegador guardar', async () => {
    const played = stubRepository([{ igdbId: 7, at: '2026-04-02' }])

    const response = await app.inject({
      method: 'GET',
      url: `${URL}/2026`,
      cookies: as('user-a')
    })

    expect(response.statusCode).toBe(200)
    expect(response.headers['cache-control']).toBe('private, no-store')
    expect(response.json()).toMatchObject({
      year: 2026,
      total: 1,
      first: { igdbId: 7 },
      last: { igdbId: 7 }
    })
    expect(played.mock.calls[0][0]).toBe('user-a')
  })

  it('devolve 404 sem zerado no ano', async () => {
    stubRepository([])
    const response = await app.inject({
      method: 'GET',
      url: `${URL}/2026`,
      cookies: as('user-a')
    })
    expect(response.statusCode).toBe(404)
  })

  it.each(['abc', '1999', '2101', '2026.5'])('recusa o ano %s', async year => {
    stubRepository([{ igdbId: 1, at: '2026-04-02' }])
    const response = await app.inject({
      method: 'GET',
      url: `${URL}/${year}`,
      cookies: as('user-a')
    })
    expect(response.statusCode).toBe(400)
  })
})
