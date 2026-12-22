import { describe, expect, it, vi } from 'vitest'
import { WrappedNotificationRepository } from './wrapped-notification.repository'

const raw = vi.hoisted(() => vi.fn())
vi.mock('../database/db', () => ({ prisma: { $executeRaw: raw } }))

describe('WrappedNotificationRepository', () => {
  it('escolhe o ano pelo dia de Brasília, não pelo valor cru', async () => {
    raw.mockResolvedValue(1)

    await new WrappedNotificationRepository().createForYear(2026, new Date())

    const sql = raw.mock.calls[0][0].sql.replace(/\s+/g, ' ')
    expect(sql).toContain(
      "CASE WHEN ug.completed_at = date_trunc('day', ug.completed_at) THEN ug.completed_at ELSE ug.completed_at - interval '3 hours' END) >= make_timestamp("
    )
    expect(sql).toContain("interval '3 hours' END) < make_timestamp(")
    expect(sql).not.toContain('ug.completed_at >= make_timestamp(')
    expect(sql).not.toContain('ug.completed_at < make_timestamp(')
  })
})
