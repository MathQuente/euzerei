import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const tx = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
  gameList: { count: vi.fn(), create: vi.fn(), update: vi.fn() },
  gameListItem: {
    findMany: vi.fn(),
    findUnique: vi.fn(),
    aggregate: vi.fn(),
    create: vi.fn(),
    createMany: vi.fn(),
    deleteMany: vi.fn()
  }
}))

vi.mock('../database/db', () => ({
  prisma: {
    $transaction: (run: (client: typeof tx) => unknown) => run(tx)
  }
}))

import { ListRepository } from './list.repository'

const data = {
  title: 't',
  description: null,
  ranked: false,
  visibility: 'PUBLIC' as const
}

describe('ListRepository', () => {
  const repository = new ListRepository()

  beforeEach(() => {
    tx.$queryRaw.mockResolvedValue([{ version: 2 }])
    tx.gameListItem.findMany.mockResolvedValue([])
    tx.gameListItem.findUnique.mockResolvedValue(null)
    tx.gameListItem.aggregate.mockResolvedValue({
      _count: 3,
      _max: { position: 7 }
    })
    tx.gameListItem.deleteMany.mockResolvedValue({ count: 1 })
  })

  afterEach(() => vi.resetAllMocks())

  it.each([
    [99, true],
    [100, false]
  ])('with %i lists creates another: %s', async (count, creates) => {
    tx.gameList.count.mockResolvedValue(count)
    tx.gameList.create.mockResolvedValue({ id: 'x' })

    const result = await repository.create('u', data)

    expect(result !== null).toBe(creates)
    expect(tx.gameList.create).toHaveBeenCalledTimes(creates ? 1 : 0)
  })

  it('appends after the highest position, not after the count', async () => {
    expect(await repository.addItem('l', 'u', 9)).toBe('added')
    expect(tx.gameListItem.create).toHaveBeenCalledWith({
      data: { listId: 'l', igdbId: 9, position: 8 }
    })
    expect(tx.gameList.update).toHaveBeenCalled()
  })

  it.each([
    [199, 'added'],
    [200, 'full']
  ])('with %i games answers %s', async (count, result) => {
    tx.gameListItem.aggregate.mockResolvedValue({
      _count: count,
      _max: { position: count - 1 }
    })

    expect(await repository.addItem('l', 'u', 9)).toBe(result)
  })

  it('does not bump the version when the game is already there', async () => {
    tx.gameListItem.findUnique.mockResolvedValue({ id: 'i' })

    expect(await repository.addItem('l', 'u', 9)).toBe('present')
    expect(tx.gameList.update).not.toHaveBeenCalled()
  })

  it('writes nothing over a stale version or someone else’s list', async () => {
    expect(await repository.save('l', 'u', 1, data, [])).toBe('stale')
    tx.$queryRaw.mockResolvedValue([])
    expect(await repository.save('l', 'u', 2, data, [])).toBe('missing')
    expect(await repository.addItem('l', 'u', 9)).toBe('missing')
    expect(await repository.removeItem('l', 'u', 9)).toBe(false)
    expect(tx.gameList.update).not.toHaveBeenCalled()
    expect(tx.gameListItem.deleteMany).not.toHaveBeenCalled()
  })

  it('saves the given order and keeps when each game was added', async () => {
    const createdAt = new Date('2026-01-01')
    tx.gameListItem.findMany.mockResolvedValue([{ igdbId: 2, createdAt }])

    await repository.save('l', 'u', 2, data, [
      { igdbId: 2, note: 'a' },
      { igdbId: 1, note: null }
    ])

    expect(tx.gameListItem.createMany).toHaveBeenCalledWith({
      data: [
        { igdbId: 2, note: 'a', listId: 'l', position: 0, createdAt },
        {
          igdbId: 1,
          note: null,
          listId: 'l',
          position: 1,
          createdAt: undefined
        }
      ]
    })
  })
})
