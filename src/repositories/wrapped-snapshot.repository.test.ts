import { describe, expect, it, vi } from 'vitest'
import { WrappedSnapshotRepository } from './wrapped-snapshot.repository'

const raw = vi.hoisted(() => vi.fn())
vi.mock('../database/db', () => ({ prisma: { $queryRaw: raw } }))

describe('WrappedSnapshotRepository', () => {
  it('escolhe o ano pelo dia de Brasília, não pelo valor cru', async () => {
    raw.mockResolvedValue([])

    await new WrappedSnapshotRepository().pendingUsers(2026, null, 10)

    const sql = raw.mock.calls[0][0].sql.replace(/\s+/g, ' ')
    expect(sql).toContain(
      "CASE WHEN ug.completed_at = date_trunc('day', ug.completed_at) THEN ug.completed_at ELSE ug.completed_at - interval '3 hours' END) >= make_timestamp("
    )
    expect(sql).toContain("interval '3 hours' END) < make_timestamp(")
    expect(sql).not.toContain('ug.completed_at >= make_timestamp(')
    expect(sql).not.toContain('ug.completed_at < make_timestamp(')
  })
})
