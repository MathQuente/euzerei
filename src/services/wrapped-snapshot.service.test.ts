import { describe, expect, it, vi } from 'vitest'

vi.mock('../database/db', () => ({ prisma: {} }))

import {
  WrappedSnapshotService,
  wrappedFreezeYear
} from './wrapped-snapshot.service'

describe('wrappedFreezeYear', () => {
  it.each([
    ['2027-02-01T03:00:00Z', 2026],
    ['2027-02-20T12:00:00Z', 2026],
    ['2027-03-01T02:59:59Z', 2026],
    ['2028-02-10T12:00:00Z', 2027]
  ])('em %s congela o ano %i', (iso, year) => {
    expect(wrappedFreezeYear(new Date(iso))).toBe(year)
  })

  it.each([
    ['2027-02-01T02:59:59Z', 'ainda é janeiro em Brasília'],
    ['2027-03-01T03:00:00Z', 'já é março'],
    ['2027-01-15T12:00:00Z', 'janeiro: ainda recalcula'],
    ['2026-02-10T12:00:00Z', 'não há retrospectiva de 2025']
  ])('em %s não congela (%s)', iso => {
    expect(wrappedFreezeYear(new Date(iso))).toBeNull()
  })
})

function build(batches: string[][], failing: string[] = []) {
  const repository = {
    pendingUsers: vi
      .fn()
      .mockImplementation(async (_year: number, after: string | null) => {
        const all = batches.flat()
        const rest = after ? all.filter(id => id > after) : all
        return rest.slice(0, 2)
      }),
    save: vi.fn().mockResolvedValue(undefined)
  }
  const wrapped = {
    compute: vi.fn().mockImplementation(async (userId: string) => {
      if (failing.includes(userId)) throw new Error('falhou')
      return { total: 1, user: userId }
    })
  }
  const service = new WrappedSnapshotService(repository, wrapped)
  return { service, repository, wrapped }
}

describe('WrappedSnapshotService', () => {
  it('congela quem ainda não tem snapshot, em lotes', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const { service, repository } = build([['a', 'b', 'c', 'd', 'e']])
    const r = await service.run(new Date('2027-02-05T12:00:00Z'))
    expect(r).toEqual({ year: 2026, frozen: 5, failed: 0 })
    expect(repository.save).toHaveBeenCalledTimes(5)
    expect(repository.save).toHaveBeenCalledWith('c', 2026, {
      total: 1,
      user: 'c'
    })
  })

  it('uma falha não trava os outros nem repete o mesmo usuário', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { service, wrapped } = build([['a', 'b', 'c']], ['b'])
    const r = await service.run(new Date('2027-02-05T12:00:00Z'))
    expect(r).toEqual({ year: 2026, frozen: 2, failed: 1 })
    expect(wrapped.compute).toHaveBeenCalledTimes(3)
  })

  it('não toca no banco fora de fevereiro', async () => {
    const { service, repository } = build([['a']])
    const r = await service.run(new Date('2027-01-20T12:00:00Z'))
    expect(repository.pendingUsers).not.toHaveBeenCalled()
    expect(r).toEqual({ year: null, frozen: 0, failed: 0 })
  })
})
