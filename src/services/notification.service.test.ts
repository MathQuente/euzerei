import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../database/db', () => ({ prisma: {} }))

import { NotificationService } from './notification.service'
import type { NotificationRepository } from '../repositories/notification.repository'

const NOW = new Date('2026-12-10T12:00:00.000Z')
const CUTOFF = new Date('2026-09-11T12:00:00.000Z')

function fakeRepository(overrides: Record<string, unknown> = {}) {
  return {
    create: vi.fn().mockResolvedValue(undefined),
    replaceByKeyPrefix: vi.fn().mockResolvedValue(undefined),
    deleteByKeyPrefix: vi.fn().mockResolvedValue(undefined),
    countUnread: vi.fn().mockResolvedValue(3),
    findPage: vi.fn().mockResolvedValue([]),
    deleteOlderThan: vi.fn().mockResolvedValue(undefined),
    markReadByIds: vi.fn().mockResolvedValue(undefined),
    markReadBefore: vi.fn().mockResolvedValue(undefined),
    libraryChanges: vi.fn().mockResolvedValue([]),
    ...overrides
  }
}

function build(overrides: Record<string, unknown> = {}) {
  const repository = fakeRepository(overrides)
  const service = new NotificationService(
    repository as unknown as NotificationRepository,
    () => NOW
  )
  return { service, repository }
}

const row = (n: number, extra: Record<string, unknown> = {}) => ({
  id: `id-${n}`,
  type: 'IMPORT_FINISHED',
  createdAt: new Date(NOW.getTime() - n * 1000),
  readAt: null,
  data: { store: 'steam' },
  actor: null,
  ...extra
})

const IMPORT = {
  userId: 'user-1',
  store: 'steam' as const,
  since: new Date('2026-12-10T11:00:00.000Z'),
  finishedAt: new Date('2026-12-10T11:05:00.000Z'),
  warning: false
}

describe('NotificationService', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('importFinished', () => {
    const platform = (igdbId: number, name: string, kind = 'CHANGED') => ({
      igdbId,
      entity: 'PLATFORM',
      kind,
      data: { platform: name }
    })
    const game = (igdbId: number, kind: string, status = 4) => ({
      igdbId,
      entity: 'GAME',
      kind,
      data: { status }
    })

    it('counts only the games of this store, once each', async () => {
      const { service, repository } = build({
        libraryChanges: vi.fn().mockResolvedValue([
          game(1, 'ADDED'),
          platform(1, 'STEAM', 'ADDED'),
          platform(1, 'STEAM'),
          platform(2, 'STEAM'),
          // outra loja importando ao mesmo tempo
          game(3, 'ADDED'),
          platform(3, 'XBOX', 'ADDED'),
          platform(4, 'PLAYSTATION'),
          // mudança só no jogo, sem plataforma desta loja
          game(5, 'CHANGED')
        ])
      })

      await service.importFinished(IMPORT)

      expect(repository.libraryChanges).toHaveBeenCalledWith(
        'user-1',
        IMPORT.since
      )
      expect(repository.create).toHaveBeenCalledWith({
        userId: 'user-1',
        type: 'IMPORT_FINISHED',
        dedupeKey: `import:steam:${IMPORT.finishedAt.getTime()}`,
        data: { store: 'steam', added: 1, updated: 1, warning: false }
      })
    })

    it.each([
      ['steam', 1],
      ['xbox', 0],
      ['psn', 0]
    ] as const)(
      'counts a new wishlist game for %s only when the store imports wishlists',
      async (store, added) => {
        const { service, repository } = build({
          libraryChanges: vi.fn().mockResolvedValue([game(9, 'ADDED', 5)])
        })

        await service.importFinished({ ...IMPORT, store })

        if (added === 0) expect(repository.create).not.toHaveBeenCalled()
        else
          expect(repository.create.mock.calls[0][0].data).toMatchObject({
            added,
            updated: 0
          })
      }
    )

    it('says nothing when nothing changed and there is no warning', async () => {
      const { service, repository } = build()

      await service.importFinished(IMPORT)

      expect(repository.create).not.toHaveBeenCalled()
    })

    it('still warns when nothing changed but an account failed', async () => {
      const { service, repository } = build()

      await service.importFinished({ ...IMPORT, warning: true })

      expect(repository.create.mock.calls[0][0].data).toEqual({
        store: 'steam',
        added: 0,
        updated: 0,
        warning: true
      })
    })

    it('never throws', async () => {
      const { service } = build({
        libraryChanges: vi.fn().mockRejectedValue(new Error('db down'))
      })

      await expect(service.importFinished(IMPORT)).resolves.toBeUndefined()
      expect(console.warn).toHaveBeenCalled()
    })
  })

  it('records a failed import without any error text', async () => {
    const { service, repository } = build()

    await service.importFailed(IMPORT)

    expect(repository.create).toHaveBeenCalledWith({
      userId: 'user-1',
      type: 'IMPORT_FAILED',
      dedupeKey: `import:steam:${IMPORT.finishedAt.getTime()}`,
      data: { store: 'steam' }
    })
  })

  it('notifies a new follower once per follower and never throws', async () => {
    const { service, repository } = build()

    await service.newFollower('follower-1', 'target-1')

    expect(repository.create).toHaveBeenCalledWith({
      userId: 'target-1',
      type: 'NEW_FOLLOWER',
      dedupeKey: 'follow:follower-1',
      actorId: 'follower-1',
      data: {}
    })

    repository.create.mockRejectedValue(new Error('db down'))
    await expect(
      service.newFollower('follower-1', 'target-1')
    ).resolves.toBeUndefined()
  })

  describe('moderation', () => {
    const notice = {
      reviewId: 'rv-1',
      userId: 'author-1',
      igdbId: 7,
      name: 'Hades II',
      slug: 'hades-ii',
      coverUrl: null,
      reason: 'SPOILER' as const
    }
    const data = {
      igdbId: 7,
      name: 'Hades II',
      slug: 'hades-ii',
      coverUrl: null
    }

    it.each([
      ['reviewHidden', 'REVIEW_HIDDEN', `review:rv-1:hidden:${NOW.getTime()}`],
      ['reviewRemoved', 'REVIEW_REMOVED', 'review:rv-1:removed']
    ] as const)(
      '%s replaces the earlier notices of the same review',
      async (method, type, dedupeKey) => {
        const { service, repository } = build()

        if (method === 'reviewHidden') await service.reviewHidden(notice, NOW)
        else await service.reviewRemoved(notice)

        expect(repository.replaceByKeyPrefix).toHaveBeenCalledWith(
          'review:rv-1:',
          {
            userId: 'author-1',
            type,
            dedupeKey,
            igdbId: 7,
            data: { ...data, reason: 'SPOILER' }
          }
        )
      }
    )

    it('says a review is back without repeating the reason', async () => {
      const { service, repository } = build()

      await service.reviewRestored(notice, NOW)

      expect(repository.replaceByKeyPrefix.mock.calls[0][1]).toMatchObject({
        type: 'REVIEW_RESTORED',
        dedupeKey: `review:rv-1:restored:${NOW.getTime()}`,
        data
      })
      expect(
        repository.replaceByKeyPrefix.mock.calls[0][1].data
      ).not.toHaveProperty('reason')
    })

    it('forgets the notices of a review without ever throwing', async () => {
      const { service, repository } = build()

      await service.forgetReview('author-1', 'rv-1')
      expect(repository.deleteByKeyPrefix).toHaveBeenCalledWith(
        'author-1',
        'review:rv-1:'
      )

      repository.deleteByKeyPrefix.mockRejectedValue(new Error('db'))
      await expect(
        service.forgetReview('author-1', 'rv-1')
      ).resolves.toBeUndefined()
    })

    it('leaves the reason out when nobody reported, and never throws', async () => {
      const { service, repository } = build()

      await service.reviewHidden({ ...notice, reason: undefined }, NOW)
      expect(
        repository.replaceByKeyPrefix.mock.calls[0][1].data
      ).not.toHaveProperty('reason')

      repository.replaceByKeyPrefix.mockRejectedValue(new Error('db'))
      await expect(service.reviewRemoved(notice)).resolves.toBeUndefined()
    })
  })

  it('counts unread only within the last 90 days', async () => {
    const { service, repository } = build()

    await expect(service.unreadCount('user-1')).resolves.toEqual({ count: 3 })
    expect(repository.countUnread).toHaveBeenCalledWith('user-1', CUTOFF)
  })

  describe('list', () => {
    it('removes old rows, returns a page and no cursor at the end', async () => {
      const { service, repository } = build({
        findPage: vi.fn().mockResolvedValue([row(1), row(2, { readAt: NOW })])
      })

      const page = await service.list('user-1')

      expect(repository.deleteOlderThan).toHaveBeenCalledWith('user-1', CUTOFF)
      expect(repository.findPage).toHaveBeenCalledWith(
        'user-1',
        CUTOFF,
        21,
        undefined
      )
      expect(page.nextCursor).toBeNull()
      expect(page.items[0]).toEqual({
        id: 'id-1',
        type: 'IMPORT_FINISHED',
        createdAt: row(1).createdAt.toISOString(),
        read: false,
        data: { store: 'steam' },
        actor: null
      })
      expect(page.items[1].read).toBe(true)
    })

    it('gives the last returned id as cursor when there is more', async () => {
      const rows = Array.from({ length: 21 }, (_, i) => row(i + 1))
      const { service, repository } = build({
        findPage: vi.fn().mockResolvedValue(rows)
      })

      const page = await service.list('user-1', 'cursor-id')

      expect(repository.findPage).toHaveBeenCalledWith(
        'user-1',
        CUTOFF,
        21,
        'cursor-id'
      )
      expect(page.items).toHaveLength(20)
      expect(page.nextCursor).toBe('id-20')
    })

    it('still lists when removing old rows fails', async () => {
      const { service } = build({
        deleteOlderThan: vi.fn().mockRejectedValue(new Error('db down'))
      })

      await expect(service.list('user-1')).resolves.toEqual({
        items: [],
        nextCursor: null
      })
    })
  })

  it('marks by ids or up to a moment, always for the owner', async () => {
    const { service, repository } = build()

    await service.markRead('user-1', { ids: ['a'] })
    await service.markRead('user-1', { before: '2026-12-10T11:00:00.123Z' })

    expect(repository.markReadByIds).toHaveBeenCalledWith('user-1', ['a'], NOW)
    expect(repository.markReadBefore).toHaveBeenCalledWith(
      'user-1',
      new Date('2026-12-10T11:00:00.123Z'),
      NOW
    )
  })

  describe('lists', () => {
    const list = { id: 'list-1', userId: 'owner-1', title: 'Melhores' }
    const notice = { listId: 'list-1', userId: 'owner-1', title: 'Melhores' }

    it('keys a like by list and person', async () => {
      const { service, repository } = build()

      await service.listLiked('fan-1', list)

      expect(repository.create).toHaveBeenCalledWith({
        userId: 'owner-1',
        type: 'LIST_LIKED',
        dedupeKey: 'list:list-1:like:fan-1',
        actorId: 'fan-1',
        data: { listId: 'list-1', title: 'Melhores' }
      })
    })

    it.each([
      ['listHidden', 'LIST_HIDDEN'],
      ['listRestored', 'LIST_RESTORED'],
      ['listRemoved', 'LIST_REMOVED']
    ] as const)(
      '%s replaces only the earlier moderation notice',
      async (method, type) => {
        const { service, repository } = build()

        await service[method](notice)

        const [prefix, input] = repository.replaceByKeyPrefix.mock.calls[0]
        expect(prefix).toBe('list:list-1:mod:')
        expect(input).toMatchObject({ type, userId: 'owner-1' })
        expect(input.dedupeKey.startsWith(prefix)).toBe(true)
      }
    )

    it('forgets every notice of a deleted list', async () => {
      const { service, repository } = build()

      await service.forgetList('owner-1', 'list-1')

      expect(repository.deleteByKeyPrefix).toHaveBeenCalledWith(
        'owner-1',
        'list:list-1:'
      )
    })
  })
})
