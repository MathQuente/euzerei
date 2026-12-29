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
import { ListRepository } from '../repositories/list.repository'
import { UserRepository } from '../repositories/users.repository'
import { GameCacheService } from '../services/game-cache.service'
import { listRoutes } from './lists'

const OWNER = '0b8f6f0e-1111-4222-8333-944455556666'
const OTHER = '1c9a7a1f-2222-4333-9444-a55566667777'
const LIST = '2dab8b2a-3333-4444-a555-b66677778888'

const stored = (over: Record<string, unknown> = {}) =>
  ({
    id: LIST,
    userId: OWNER,
    title: 'Melhores',
    description: null,
    ranked: true,
    visibility: 'PUBLIC',
    hiddenAt: null,
    version: 3,
    updatedAt: new Date('2026-12-26T00:00:00Z'),
    user: { id: OWNER, userName: 'dona' },
    items: [{ igdbId: 7, note: 'ótimo' }],
    ...over
  }) as never

const body = (over: Record<string, unknown> = {}) => ({
  version: 3,
  title: 'Melhores',
  description: null,
  ranked: true,
  visibility: 'PUBLIC',
  items: [{ igdbId: 7, note: null }],
  ...over
})

describe('list routes', () => {
  let app: FastifyInstance

  const as = (userId: string) => ({
    accessToken: app.jwt.sign({ userId, tokenType: 'access' })
  })

  beforeEach(async () => {
    vi.stubEnv('SECRET_JWT_KEY', 'a'.repeat(40))
    vi.stubEnv('FRONTEND_URL', 'http://localhost:5173')
    const repo = ListRepository.prototype
    vi.spyOn(repo, 'findById').mockResolvedValue(stored())
    vi.spyOn(repo, 'findGames').mockResolvedValue([
      { igdbId: 7, name: 'Portal', slug: 'portal', coverUrl: null }
    ])
    vi.spyOn(repo, 'findRatings').mockResolvedValue([])
    vi.spyOn(repo, 'isOwner').mockResolvedValue(true)
    vi.spyOn(repo, 'findPlayedIds').mockResolvedValue([7])
    app = fastify()
    app.setValidatorCompiler(validatorCompiler)
    app.setSerializerCompiler(serializerCompiler)
    app.setErrorHandler(errorHandler)
    Jwt.initSetup(app)
    await app.register(listRoutes)
    await app.ready()
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    await app.close()
  })

  const get = (userId?: string) =>
    app.inject({
      method: 'GET',
      url: `/lists/${LIST}`,
      cookies: userId ? as(userId) : {}
    })

  it('shows a public list to anonymous visitors without progress', async () => {
    const response = await get()

    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({
      isOwner: false,
      playedIds: null,
      items: [{ igdbId: 7, name: 'Portal', note: 'ótimo' }]
    })
  })

  it('gives a signed-in viewer their own progress', async () => {
    const response = await get(OTHER)

    expect(response.json()).toMatchObject({ isOwner: false, playedIds: [7] })
    expect(ListRepository.prototype.findPlayedIds).toHaveBeenCalledWith(
      OTHER,
      [7]
    )
  })

  it.each([
    ['private', { visibility: 'PRIVATE' }],
    ['hidden', { hiddenAt: new Date() }]
  ])('hides a %s list from everyone but the owner', async (_label, over) => {
    vi.mocked(ListRepository.prototype.findById).mockResolvedValue(stored(over))

    expect((await get()).statusCode).toBe(404)
    expect((await get(OTHER)).statusCode).toBe(404)
    expect((await get(OWNER)).statusCode).toBe(200)
  })

  it.each([
    ['POST', '/lists', { title: 'x' }],
    ['GET', '/lists/mine', undefined],
    ['PUT', `/lists/${LIST}`, body()],
    ['DELETE', `/lists/${LIST}`, undefined],
    ['POST', `/lists/${LIST}/items`, { igdbId: 7 }],
    ['DELETE', `/lists/${LIST}/items/7`, undefined]
  ] as const)('%s %s needs a session', async (method, url, payload) => {
    expect((await app.inject({ method, url, payload })).statusCode).toBe(401)
  })

  const put = (payload: object) =>
    app.inject({
      method: 'PUT',
      url: `/lists/${LIST}`,
      cookies: as(OWNER),
      payload
    })

  it.each([
    ['saved', 200],
    ['stale', 409],
    ['missing', 404]
  ] as const)('answers a %s save with %i', async (result, status) => {
    const save = vi
      .spyOn(ListRepository.prototype, 'save')
      .mockResolvedValue(result)

    expect((await put(body())).statusCode).toBe(status)
    expect(save).toHaveBeenCalledWith(
      LIST,
      OWNER,
      3,
      expect.objectContaining({ title: 'Melhores' }),
      [{ igdbId: 7, note: null }]
    )
  })

  it.each([
    [
      'a repeated game',
      {
        items: [
          { igdbId: 7, note: null },
          { igdbId: 7, note: null }
        ]
      }
    ],
    ['a blank title', { title: '   ' }],
    ['a title over 80 characters', { title: 'x'.repeat(81) }],
    [
      'a note over 280 characters',
      { items: [{ igdbId: 7, note: 'x'.repeat(281) }] }
    ],
    [
      'more than 200 games',
      {
        items: Array.from({ length: 201 }, (_, i) => ({
          igdbId: i + 1,
          note: null
        }))
      }
    ]
  ])('rejects %s without saving', async (_label, over) => {
    const save = vi.spyOn(ListRepository.prototype, 'save')

    expect((await put(body(over))).statusCode).toBe(400)
    expect(save).not.toHaveBeenCalled()
  })

  it('refuses a new list past the limit', async () => {
    vi.spyOn(ListRepository.prototype, 'create').mockResolvedValue(null)

    const response = await app.inject({
      method: 'POST',
      url: '/lists',
      cookies: as(OWNER),
      payload: { title: 'Mais uma' }
    })

    expect(response.statusCode).toBe(409)
  })

  it.each([
    ['added', 204],
    ['present', 204],
    ['full', 409],
    ['missing', 404]
  ] as const)('answers an %s item with %i', async (result, status) => {
    vi.spyOn(ListRepository.prototype, 'addItem').mockResolvedValue(result)

    const response = await app.inject({
      method: 'POST',
      url: `/lists/${LIST}/items`,
      cookies: as(OWNER),
      payload: { igdbId: 7 }
    })

    expect(response.statusCode).toBe(status)
  })

  it.each([
    ['PUT', `/lists/${LIST}`, body({ items: [{ igdbId: 99, note: null }] })],
    ['POST', `/lists/${LIST}/items`, { igdbId: 99 }]
  ] as const)(
    '%s %s on a list that is not yours never looks up games',
    async (method, url, payload) => {
      vi.mocked(ListRepository.prototype.isOwner).mockResolvedValue(false)

      const response = await app.inject({
        method,
        url,
        cookies: as(OTHER),
        payload
      })

      expect(response.statusCode).toBe(404)
      expect(ListRepository.prototype.isOwner).toHaveBeenCalledWith(LIST, OTHER)
      // `findGames` é o primeiro passo da busca de jogos, antes do IGDB.
      expect(ListRepository.prototype.findGames).not.toHaveBeenCalled()
    }
  )

  it('stops looking up games after the first unknown one', async () => {
    vi.mocked(ListRepository.prototype.findGames).mockResolvedValue([])
    const lookup = vi
      .spyOn(GameCacheService.prototype, 'ensureCached')
      .mockResolvedValue(false)
    const items = Array.from({ length: 200 }, (_, i) => ({
      igdbId: i + 1,
      note: null
    }))

    expect((await put(body({ items }))).statusCode).toBe(404)
    expect(lookup).toHaveBeenCalledTimes(4)
  })

  it('lists only public lists on a profile and all of them for the owner', async () => {
    vi.spyOn(UserRepository.prototype, 'findUserById').mockResolvedValue({
      id: OWNER
    } as never)
    const page = vi
      .spyOn(ListRepository.prototype, 'findPage')
      .mockResolvedValue({ total: 0, lists: [] })

    await app.inject({ method: 'GET', url: `/users/${OWNER}/lists` })
    await app.inject({ method: 'GET', url: '/lists/mine', cookies: as(OWNER) })

    expect(page.mock.calls.map(call => call[1].publicOnly)).toEqual([
      true,
      false
    ])
  })
})
