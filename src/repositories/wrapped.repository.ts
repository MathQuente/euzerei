import { Prisma } from '../database/prisma-client'
import { prisma } from '../database/db'
import { PLAYED_STATUS_ID } from '../utils/library-status'

export interface WrappedPlayedRow {
  igdbId: number
  completedAt: Date
  hours: number | null
  platforms: string[]
}

export interface WrappedGameRow {
  igdbId: number
  name: string
  slug: string | null
  coverUrl: string | null
  genres: string[]
  releaseDate: number | null
}

const COMPLETION_DAY = Prisma.raw(
  "(CASE WHEN ug.completed_at = date_trunc('day', ug.completed_at) THEN ug.completed_at ELSE ug.completed_at - interval '3 hours' END)"
)

/** `completionDay` em SQL, para escolher por ano as linhas de `user_games ug`. */
export function completedInYear(year: number) {
  return Prisma.sql`${COMPLETION_DAY} >= make_timestamp(${year}::int, 1, 1, 0, 0, 0)
    AND ${COMPLETION_DAY} < make_timestamp(${year + 1}::int, 1, 1, 0, 0, 0)`
}

export class WrappedRepository {
  async playedBetween(
    userId: string,
    from: Date,
    to: Date
  ): Promise<WrappedPlayedRow[]> {
    const rows = await prisma.userGame.findMany({
      where: {
        userId,
        userGamesStatusId: PLAYED_STATUS_ID,
        completedAt: { gte: from, lt: to }
      },
      select: {
        igdbId: true,
        completedAt: true,
        UserGameStats: { select: { hoursPlayed: true } },
        platforms: { select: { platform: true } }
      },
      orderBy: [{ completedAt: 'asc' }, { igdbId: 'asc' }]
    })

    return rows.flatMap(row => {
      if (!row.completedAt) return []
      return [
        {
          igdbId: row.igdbId,
          completedAt: row.completedAt,
          hours:
            row.UserGameStats?.hoursPlayed == null
              ? null
              : Number(row.UserGameStats.hoursPlayed),
          platforms: row.platforms.map(p => p.platform)
        }
      ]
    })
  }

  async games(igdbIds: number[]): Promise<WrappedGameRow[]> {
    if (!igdbIds.length) return []
    return prisma.gameCache.findMany({
      where: { igdbId: { in: igdbIds } },
      select: {
        igdbId: true,
        name: true,
        slug: true,
        coverUrl: true,
        genres: true,
        releaseDate: true
      }
    })
  }

  async ratings(userId: string, igdbIds: number[]) {
    if (!igdbIds.length) return []
    return prisma.rating.findMany({
      where: {
        userId,
        igdbId: { in: igdbIds }
      },
      select: { igdbId: true, value: true }
    })
  }

  async reviews(userId: string, igdbIds: number[]) {
    if (!igdbIds.length) return []
    return prisma.review.findMany({
      where: {
        userId,
        igdbId: { in: igdbIds },
        hiddenAt: null
      },
      select: { igdbId: true, text: true, createdAt: true },
      orderBy: { createdAt: 'desc' }
    })
  }
}
