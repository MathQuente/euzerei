import { describe, expect, it, vi } from 'vitest'

vi.mock('../database/db', () => ({ prisma: {} }))

import {
  WrappedNotificationService,
  wrappedNoticeYear
} from './wrapped-notification.service'

describe('wrappedNoticeYear', () => {
  it.each([
    ['2027-01-01T03:00:00Z', 2026],
    ['2027-01-15T12:00:00Z', 2026],
    ['2027-02-01T02:59:59Z', 2026],
    ['2028-01-10T12:00:00Z', 2027]
  ])('em %s avisa o ano %i', (iso, year) => {
    expect(wrappedNoticeYear(new Date(iso))).toBe(year)
  })

  it.each([
    ['2027-01-01T02:59:59Z', 'ainda é 31/12 em Brasília'],
    ['2027-02-01T03:00:00Z', 'já é fevereiro em Brasília'],
    ['2026-12-20T12:00:00Z', 'dezembro'],
    ['2026-01-10T12:00:00Z', 'janeiro de 2026: não há retrospectiva de 2025']
  ])('em %s não avisa (%s)', iso => {
    expect(wrappedNoticeYear(new Date(iso))).toBeNull()
  })
})

describe('WrappedNotificationService', () => {
  it('cria os avisos do ano que acabou, em janeiro', async () => {
    const repository = { createForYear: vi.fn().mockResolvedValue(3) }
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const now = new Date('2027-01-05T12:00:00Z')
    const result = await new WrappedNotificationService(repository).run(now)
    expect(repository.createForYear).toHaveBeenCalledWith(2026, now)
    expect(result).toEqual({ year: 2026, notified: 3 })
  })

  it('não toca no banco fora de janeiro', async () => {
    const repository = { createForYear: vi.fn() }
    const result = await new WrappedNotificationService(repository).run(
      new Date('2026-12-20T12:00:00Z')
    )
    expect(repository.createForYear).not.toHaveBeenCalled()
    expect(result).toEqual({ year: null, notified: 0 })
  })
})
