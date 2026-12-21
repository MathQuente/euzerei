import { Prisma } from '../database/prisma-client'
import { prisma } from '../database/db'
import { PLAYED_STATUS_ID } from '../utils/library-status'

export class WrappedSnapshotRepository {
  async find(userId: string, year: number) {
    const row = await prisma.wrappedSnapshot.findUnique({
      where: { userId_year: { userId, year } },
      select: { data: true }
    })
    return row?.data ?? null
  }

  /**
   * Quem zerou algo no ano (data em UTC, a regra da retrospectiva), ainda sem
   * snapshot, em ordem de id e a partir de `after`, para andar em lotes.
   */
  async pendingUsers(year: number, after: string | null, limit: number) {
    const rows = await prisma.$queryRaw<{ user_id: string }[]>(Prisma.sql`
      SELECT DISTINCT ug.user_id
      FROM user_games ug
      JOIN users u ON u.id = ug.user_id AND u.suspended_at IS NULL
      WHERE ug.user_games_status_id = ${PLAYED_STATUS_ID}
        AND ug.completed_at >= make_timestamp(${year}::int, 1, 1, 0, 0, 0)
        AND ug.completed_at < make_timestamp(${year + 1}::int, 1, 1, 0, 0, 0)
        AND (${after}::text IS NULL OR ug.user_id > ${after}::text)
        AND NOT EXISTS (
          SELECT 1 FROM wrapped_snapshots s
          WHERE s.user_id = ug.user_id AND s.year = ${year}::int
        )
      ORDER BY ug.user_id
      LIMIT ${limit}
    `)
    return rows.map(row => row.user_id)
  }

  async save(userId: string, year: number, data: unknown) {
    await prisma.wrappedSnapshot.createMany({
      data: [{ userId, year, data: data as Prisma.InputJsonValue }],
      skipDuplicates: true
    })
  }
}
