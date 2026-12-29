import { prisma } from '../database/db'
import { Prisma } from '../database/prisma-client'
import { escapeLike } from '../utils/escape-like'
import { mainReportReason, currentReports } from '../utils/review-reason'
import type { AdminReviewsStatus } from '../schemas/admin-reviews.schema'
import type { ReviewActionAudit } from './admin-review-actions.repository'
import { writeModerationAudit } from './admin-review-actions.repository'

export interface ListQueueRow {
  id: string
  title: string
  handle: string
  gamesAmount: number
  hiddenAt: Date | null
  totalReports: number
  openReports: number
  mainReason: string | null
  oldestOpenAt: Date | null
  lastResolvedAt: Date | null
  lastActivityAt: Date
  editedAfterReport: boolean
}

function queueFilters(status: AdminReviewsStatus, q: string | undefined) {
  const text = q?.replace(/^@+/, '').trim()
  const search = text
    ? Prisma.sql`AND (u.user_name ILIKE ${`%${escapeLike(text)}%`} OR gl.title ILIKE ${`%${escapeLike(text)}%`})`
    : Prisma.empty
  const where =
    status === 'open' || status === 'resolved'
      ? Prisma.sql`AND gl.hidden_at IS NULL`
      : status === 'hidden'
        ? Prisma.sql`AND gl.hidden_at IS NOT NULL`
        : Prisma.empty
  const having =
    status === 'open'
      ? Prisma.sql`HAVING COUNT(rp.id) FILTER (WHERE rp.resolved_at IS NULL) > 0`
      : status === 'resolved'
        ? Prisma.sql`HAVING COUNT(rp.id) > 0 AND COUNT(rp.id) FILTER (WHERE rp.resolved_at IS NULL) = 0`
        : Prisma.empty
  return { search, where, having }
}

const QUEUE_FROM = Prisma.sql`
  FROM game_lists gl
  JOIN users u ON u.id = gl.user_id
  LEFT JOIN game_list_reports rp ON rp.list_id = gl.id
`
/** Só entra quem foi denunciado ou ocultado: as outras listas, privadas inclusive, o painel não lê. */
const IN_QUEUE = Prisma.sql`WHERE (rp.id IS NOT NULL OR gl.hidden_at IS NOT NULL)`

function queueOrder(status: AdminReviewsStatus) {
  switch (status) {
    case 'open':
      return Prisma.sql`ORDER BY MIN(rp.created_at) FILTER (WHERE rp.resolved_at IS NULL) ASC, gl.id ASC`
    case 'resolved':
      return Prisma.sql`ORDER BY MAX(rp.resolved_at) DESC, gl.id DESC`
    case 'hidden':
      return Prisma.sql`ORDER BY gl.hidden_at DESC, gl.id DESC`
    default:
      return Prisma.sql`ORDER BY GREATEST(MAX(rp.created_at), MAX(rp.resolved_at), gl.hidden_at) DESC, gl.id DESC`
  }
}

const inQueueWhere = {
  OR: [{ reports: { some: {} } }, { hiddenAt: { not: null } }]
} satisfies Prisma.GameListWhereInput

export class AdminListsRepository {
  async findQueue(
    status: AdminReviewsStatus,
    q: string | undefined,
    skip: number,
    take: number
  ): Promise<[number, ListQueueRow[]]> {
    const { search, where, having } = queueFilters(status, q)

    const [counted, rows] = await Promise.all([
      prisma.$queryRaw<[{ count: bigint }]>(Prisma.sql`
        SELECT COUNT(*) AS count FROM (
          SELECT gl.id ${QUEUE_FROM} ${IN_QUEUE} ${where} ${search}
          GROUP BY gl.id, u.user_name ${having}
        ) q
      `),
      prisma.$queryRaw<
        Array<
          Omit<ListQueueRow, 'openReports' | 'totalReports' | 'gamesAmount'> & {
            openReports: bigint
            totalReports: bigint
            gamesAmount: bigint
          }
        >
      >(Prisma.sql`
        SELECT
          gl.id,
          gl.title,
          u.user_name AS "handle",
          (SELECT COUNT(*) FROM game_list_items i WHERE i.list_id = gl.id) AS "gamesAmount",
          gl.hidden_at AS "hiddenAt",
          COUNT(rp.id) AS "totalReports",
          COUNT(rp.id) FILTER (WHERE rp.resolved_at IS NULL) AS "openReports",
          (
            SELECT x.reason::text FROM game_list_reports x
            WHERE x.list_id = gl.id
              AND (x.resolved_at IS NULL OR NOT EXISTS (
                SELECT 1 FROM game_list_reports o WHERE o.list_id = gl.id AND o.resolved_at IS NULL
              ))
            GROUP BY x.reason ORDER BY COUNT(*) DESC, x.reason LIMIT 1
          ) AS "mainReason",
          MIN(rp.created_at) FILTER (WHERE rp.resolved_at IS NULL) AS "oldestOpenAt",
          MAX(rp.resolved_at) AS "lastResolvedAt",
          GREATEST(MAX(rp.created_at), MAX(rp.resolved_at), gl.hidden_at, gl.created_at) AS "lastActivityAt",
          COALESCE(BOOL_OR(rp.resolved_at IS NULL AND gl.updated_at > rp.list_updated_at), false) AS "editedAfterReport"
        ${QUEUE_FROM} ${IN_QUEUE} ${where} ${search}
        GROUP BY gl.id, u.user_name ${having}
        ${queueOrder(status)}
        LIMIT ${take} OFFSET ${skip}
      `)
    ])

    return [
      Number(counted[0].count),
      rows.map(row => ({
        ...row,
        gamesAmount: Number(row.gamesAmount),
        openReports: Number(row.openReports),
        totalReports: Number(row.totalReports)
      }))
    ]
  }

  async summaryCounts(weekStart: Date, decisionsSince: Date) {
    const published = {
      visibility: 'PUBLIC',
      hiddenAt: null,
      items: { some: {} }
    } satisfies Prisma.GameListWhereInput

    const [counts, decision] = await Promise.all([
      prisma.$transaction([
        prisma.gameListReport.count({ where: { resolvedAt: null } }),
        prisma.gameList.count({
          where: { reports: { some: { resolvedAt: null } } }
        }),
        prisma.gameListReport.aggregate({
          where: { resolvedAt: null },
          _min: { createdAt: true }
        }),
        prisma.gameList.count({ where: published }),
        prisma.gameList.count({
          where: { ...published, createdAt: { gte: weekStart } }
        }),
        prisma.gameList.count({ where: { hiddenAt: { not: null } } })
      ]),
      prisma.$queryRaw<[{ days: number | null }]>(Prisma.sql`
        SELECT AVG(EXTRACT(EPOCH FROM (g.resolved_at - g.first_report)) / 86400)::float AS days
        FROM (
          SELECT list_id, resolved_at, MIN(created_at) AS first_report
          FROM game_list_reports
          WHERE resolved_at >= ${decisionsSince}
          GROUP BY list_id, resolved_at
        ) g
      `)
    ])

    return { counts, decisionDays: decision[0]?.days ?? null }
  }

  async findDetail(id: string) {
    const list = await prisma.gameList.findFirst({
      where: { id, ...inQueueWhere },
      select: {
        id: true,
        title: true,
        description: true,
        ranked: true,
        visibility: true,
        createdAt: true,
        updatedAt: true,
        hiddenAt: true,
        user: {
          select: {
            id: true,
            userName: true,
            role: true,
            createdAt: true,
            suspendedAt: true
          }
        },
        items: {
          orderBy: { position: 'asc' },
          select: { igdbId: true, note: true }
        },
        reports: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: {
            reason: true,
            createdAt: true,
            listUpdatedAt: true,
            resolvedAt: true,
            resolution: true,
            reporter: { select: { userName: true } }
          }
        }
      }
    })
    if (!list) return null

    const [games, listsTotal, listsReported] = await prisma.$transaction([
      prisma.gameCache.findMany({
        where: { igdbId: { in: list.items.map(item => item.igdbId) } },
        select: { igdbId: true, name: true }
      }),
      prisma.gameList.count({ where: { userId: list.user.id } }),
      prisma.gameList.count({
        where: { userId: list.user.id, reports: { some: {} } }
      })
    ])

    return { list, games, listsTotal, listsReported }
  }

  async findTarget(id: string) {
    const list = await prisma.gameList.findFirst({
      where: { id, ...inQueueWhere },
      select: {
        id: true,
        userId: true,
        title: true,
        hiddenAt: true,
        user: { select: { userName: true } },
        _count: { select: { reports: true } }
      }
    })
    if (!list) return null

    const reasons = await prisma.gameListReport.groupBy({
      by: ['reason'],
      where: { listId: id, ...currentReports(list.hiddenAt) },
      _count: { _all: true }
    })

    return {
      id: list.id,
      userId: list.userId,
      title: list.title,
      handle: list.user.userName,
      reason: mainReportReason(
        reasons.map(row => ({ reason: row.reason, count: row._count._all }))
      ),
      reports: list._count.reports
    }
  }

  /** SQL cru para não mexer em `updated_at`, a data da última edição do autor. */
  hide(id: string, now: Date, audit: ReviewActionAudit): Promise<boolean> {
    return prisma.$transaction(async tx => {
      const changed = await tx.$executeRaw`
        UPDATE game_lists SET hidden_at = ${now} WHERE id = ${id} AND hidden_at IS NULL
      `
      if (changed !== 1) return false
      const { count } = await tx.gameListReport.updateMany({
        where: { listId: id, resolvedAt: null },
        data: {
          resolvedAt: now,
          resolvedById: audit.actorId,
          resolution: 'HIDDEN'
        }
      })
      await writeModerationAudit(tx, audit, count)
      return true
    })
  }

  restore(id: string, audit: ReviewActionAudit): Promise<boolean> {
    return prisma.$transaction(async tx => {
      const changed = await tx.$executeRaw`
        UPDATE game_lists SET hidden_at = NULL WHERE id = ${id} AND hidden_at IS NOT NULL
      `
      if (changed !== 1) return false
      await writeModerationAudit(tx, audit, 0)
      return true
    })
  }

  dismiss(id: string, now: Date, audit: ReviewActionAudit): Promise<boolean> {
    return prisma.$transaction(async tx => {
      const { count } = await tx.gameListReport.updateMany({
        where: { listId: id, resolvedAt: null },
        data: {
          resolvedAt: now,
          resolvedById: audit.actorId,
          resolution: 'DISMISSED'
        }
      })
      if (count === 0) return false
      await writeModerationAudit(tx, audit, count)
      return true
    })
  }

  deleteList(id: string) {
    return prisma.gameList.delete({ where: { id }, select: { id: true } })
  }
}
