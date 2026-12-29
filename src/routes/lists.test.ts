import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fastify, { FastifyInstance } from 'fastify'

vi.mock('../database/db', () => ({ prisma: {} }))
vi.mock('../database/redis', () => ({ redis: {} }))
vi.mock('../repositories/cache.repository', () => ({
  CacheRepository: class {
    get = vi.fn().mockResolvedValue(null)
    mget = vi.fn().mockResolvedValue([null, null])
    set = vi.fn()
  }
}))

import { Prisma } from '../database/prisma-client'
import { errorHandler } from '../error-handler'
import { Jwt } from '../jwt'
import { ListRepository } from '../repositories/list.repository'
import { UserRepository } from '../repositories/users.repository'
import { GameCacheService } from '../services/game-cache.service'
import { setupZodTypeProvider } from '../utils/validator-compiler'
import { listRoutes } from './lists'
import { NotificationService } from '../services/notification.service'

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
    likes: [],
    reports: [],
    clonedFrom: null,
    _count: { likes: 2 },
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
    setupZodTypeProvider(app)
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
    ['DELETE', `/lists/${LIST}/items/7`, undefined],
    ['PUT', `/lists/${LIST}/like`, undefined],
    ['DELETE', `/lists/${LIST}/like`, undefined],
    ['POST', `/lists/${LIST}/clone`, undefined],
    ['POST', `/lists/${LIST}/reports`, { reason: 'SPAM' }]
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

  const access = (over: Record<string, unknown> = {}) =>
    vi.spyOn(ListRepository.prototype, 'findAccess').mockResolvedValue({
      id: LIST,
      userId: OWNER,
      title: 'Melhores',
      visibility: 'PUBLIC',
      hiddenAt: null,
      updatedAt: new Date('2026-12-26T00:00:00Z'),
      ...over
    } as never)

  const social = () => {
    const repo = ListRepository.prototype
    return {
      like: vi.spyOn(repo, 'like').mockResolvedValue(true),
      unlike: vi.spyOn(repo, 'unlike').mockResolvedValue(),
      clone: vi.spyOn(repo, 'clone').mockResolvedValue({ id: LIST }),
      report: vi.spyOn(repo, 'createReport').mockResolvedValue()
    }
  }

  const socialRoutes = [
    ['PUT', 'like', undefined, 204],
    ['DELETE', 'like', undefined, 204],
    ['POST', 'clone', undefined, 201],
    ['POST', 'reports', { reason: 'SPAM' }, 201]
  ] as const

  const call = (
    method: 'PUT' | 'POST' | 'DELETE',
    action: string,
    userId: string,
    payload?: object
  ) =>
    app.inject({
      method,
      url: `/lists/${LIST}/${action}`,
      cookies: as(userId),
      payload
    })

  it.each(socialRoutes)(
    '%s %s works on a public list from someone else',
    async (method, action, payload, status) => {
      access()
      social()
      vi.spyOn(NotificationService.prototype, 'listLiked').mockResolvedValue()

      expect((await call(method, action, OTHER, payload)).statusCode).toBe(
        status
      )
    }
  )

  it('removes the caller own like even after the list stops being visible', async () => {
    access({ visibility: 'PRIVATE', hiddenAt: new Date() })
    const { unlike } = social()

    expect((await call('DELETE', 'like', OTHER)).statusCode).toBe(204)
    expect(unlike).toHaveBeenCalledWith(LIST, OTHER)
  })

  const gated = socialRoutes.filter(([method]) => method !== 'DELETE')

  describe.each(gated)('%s %s', (method, action, payload) => {
    it.each([
      ['private', { visibility: 'PRIVATE' }, OTHER, 404],
      ['hidden', { hiddenAt: new Date() }, OTHER, 404],
      ['own', {}, OWNER, 403]
    ])('refuses a %s list', async (_label, over, userId, status) => {
      access(over)
      const spies = social()

      expect((await call(method, action, userId, payload)).statusCode).toBe(
        status
      )
      for (const spy of Object.values(spies)) {
        expect(spy).not.toHaveBeenCalled()
      }
    })

    it('answers 404 for a list that does not exist', async () => {
      vi.spyOn(ListRepository.prototype, 'findAccess').mockResolvedValue(null)

      expect((await call(method, action, OTHER, payload)).statusCode).toBe(404)
    })
  })

  it('warns the owner only on the first like', async () => {
    access()
    const { like } = social()
    const notice = vi
      .spyOn(NotificationService.prototype, 'listLiked')
      .mockResolvedValue()

    await call('PUT', 'like', OTHER)
    expect(notice).toHaveBeenCalledTimes(1)
    like.mockResolvedValue(false)
    await call('PUT', 'like', OTHER)

    expect(notice).toHaveBeenCalledTimes(1)
    expect(notice).toHaveBeenCalledWith(
      OTHER,
      expect.objectContaining({ id: LIST, userId: OWNER })
    )
  })

  it.each([
    ['full', 409],
    ['missing', 404]
  ] as const)('answers a %s clone with %i', async (result, status) => {
    access()
    social().clone.mockResolvedValue(result)

    expect((await call('POST', 'clone', OTHER)).statusCode).toBe(status)
  })

  it('records a report with the edit it saw', async () => {
    access()
    const { report } = social()

    await call('POST', 'reports', OTHER, { reason: 'SPOILER' })

    expect(report).toHaveBeenCalledWith({
      listId: LIST,
      reporterId: OTHER,
      reason: 'SPOILER',
      listUpdatedAt: new Date('2026-12-26T00:00:00Z')
    })
  })

  it('answers 409 to a repeated report and 400 to an unknown reason', async () => {
    access()
    social().report.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'x'
      })
    )

    expect(
      (await call('POST', 'reports', OTHER, { reason: 'SPAM' })).statusCode
    ).toBe(409)
    expect(
      (await call('POST', 'reports', OTHER, { reason: 'x' })).statusCode
    ).toBe(400)
  })

  it('tells the viewer about their like and report', async () => {
    vi.mocked(ListRepository.prototype.findById).mockResolvedValue(
      stored({ likes: [{ userId: OTHER }], reports: [{ id: 'r' }] })
    )

    expect((await get(OTHER)).json()).toMatchObject({
      likesAmount: 2,
      likedByMe: true,
      reportedByMe: true,
      hidden: false,
      clonedFrom: null
    })
    expect(ListRepository.prototype.findById).toHaveBeenCalledWith(LIST, OTHER)
  })

  it.each([
    ['public', 'PUBLIC', null, { listId: OTHER, userName: 'autora' }],
    ['private', 'PRIVATE', null, null],
    ['hidden', 'PUBLIC', new Date(), null]
  ])(
    'credits a %s origin only when anyone can see it',
    async (_label, visibility, hiddenAt, expected) => {
      vi.mocked(ListRepository.prototype.findById).mockResolvedValue(
        stored({
          clonedFrom: {
            id: OTHER,
            visibility,
            hiddenAt,
            user: { userName: 'autora' }
          }
        })
      )

      expect((await get()).json().clonedFrom).toEqual(expected)
    }
  )

  it('clears the notices of a deleted list', async () => {
    vi.spyOn(ListRepository.prototype, 'delete').mockResolvedValue(true)
    const forget = vi
      .spyOn(NotificationService.prototype, 'forgetList')
      .mockResolvedValue()

    await app.inject({
      method: 'DELETE',
      url: `/lists/${LIST}`,
      cookies: as(OWNER)
    })

    expect(forget).toHaveBeenCalledWith(OWNER, LIST)
  })
})
