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
import { NotificationRepository } from '../repositories/notification.repository'
import { notificationRoutes } from './notifications'

const ID = '0b8f6f0e-1111-4222-8333-944455556666'

describe('notification routes', () => {
  let app: FastifyInstance

  const as = (userId: string) => ({
    accessToken: app.jwt.sign({ userId, tokenType: 'access' })
  })

  beforeEach(async () => {
    vi.stubEnv('SECRET_JWT_KEY', 'a'.repeat(40))
    vi.stubEnv('FRONTEND_URL', 'http://localhost:5173')
    app = fastify()
    app.setValidatorCompiler(validatorCompiler)
    app.setSerializerCompiler(serializerCompiler)
    app.setErrorHandler(errorHandler)
    Jwt.initSetup(app)
    await app.register(notificationRoutes, { prefix: '/notifications' })
    await app.ready()
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    await app.close()
  })

  it.each([
    ['GET', '/notifications'],
    ['GET', '/notifications/unread-count'],
    ['POST', '/notifications/read']
  ] as const)('%s %s needs a session', async (method, url) => {
    // O corpo é validado antes do login nas rotas do projeto: manda um válido.
    const payload = method === 'POST' ? { ids: [ID] } : undefined

    expect((await app.inject({ method, url, payload })).statusCode).toBe(401)
  })

  it('counts for the logged in user', async () => {
    const count = vi
      .spyOn(NotificationRepository.prototype, 'countUnread')
      .mockResolvedValue(2)

    const response = await app.inject({
      method: 'GET',
      url: '/notifications/unread-count',
      cookies: as('user-a')
    })

    expect(response.json()).toEqual({ count: 2 })
    expect(count.mock.calls[0][0]).toBe('user-a')
  })

  it('lists with the actor and the data of each notification', async () => {
    vi.spyOn(
      NotificationRepository.prototype,
      'deleteOlderThan'
    ).mockResolvedValue(undefined)
    vi.spyOn(NotificationRepository.prototype, 'findPage').mockResolvedValue([
      {
        id: ID,
        type: 'NEW_FOLLOWER',
        createdAt: new Date('2026-12-10T12:00:00.000Z'),
        readAt: null,
        data: {},
        actor: { id: ID, userName: 'ana', profilePicture: null }
      }
    ])

    const response = await app.inject({
      method: 'GET',
      url: '/notifications',
      cookies: as('user-a')
    })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({
      items: [
        {
          id: ID,
          type: 'NEW_FOLLOWER',
          createdAt: '2026-12-10T12:00:00.000Z',
          read: false,
          data: {},
          actor: { id: ID, userName: 'ana', profilePicture: null }
        }
      ],
      nextCursor: null
    })
  })

  it('refuses a cursor that is not an id', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/notifications?cursor=abc',
      cookies: as('user-a')
    })

    expect(response.statusCode).toBe(400)
  })

  it('marks as read by ids or up to a moment', async () => {
    const byIds = vi
      .spyOn(NotificationRepository.prototype, 'markReadByIds')
      .mockResolvedValue(undefined)
    const before = vi
      .spyOn(NotificationRepository.prototype, 'markReadBefore')
      .mockResolvedValue(undefined)
    const send = (payload: object) =>
      app.inject({
        method: 'POST',
        url: '/notifications/read',
        cookies: as('user-a'),
        payload
      })

    expect((await send({ ids: [ID] })).statusCode).toBe(204)
    expect(
      (await send({ before: '2026-12-10T12:00:00.000Z' })).statusCode
    ).toBe(204)
    expect(byIds.mock.calls[0].slice(0, 2)).toEqual(['user-a', [ID]])
    expect(before.mock.calls[0][0]).toBe('user-a')
  })

  it.each([
    ['an empty body', {}],
    ['an empty list', { ids: [] }],
    ['too many ids', { ids: Array.from({ length: 51 }, () => ID) }],
    ['both forms', { ids: [ID], before: '2026-12-10T12:00:00.000Z' }],
    ['a bad date', { before: 'ontem' }]
  ])('refuses %s', async (_label, payload) => {
    const response = await app.inject({
      method: 'POST',
      url: '/notifications/read',
      cookies: as('user-a'),
      payload
    })

    expect(response.statusCode).toBe(400)
  })
})
