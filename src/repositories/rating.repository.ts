import { prisma } from '../database/db'

export class RatingRepository {
  async create(igdbId: number, value: number, userId: string) {
    return prisma.rating.upsert({
      where: { userId_igdbId: { userId, igdbId } },
      update: { value, updatedAt: new Date() },
      create: { userId, igdbId, value },
      select: { value: true }
    })
  }

  async delete(igdbId: number, userId: string) {
    return prisma.rating.delete({
      where: { userId_igdbId: { userId, igdbId } }
    })
  }

  async findUniqueByUserGame(igdbId: number, userId: string) {
    return prisma.rating.findUnique({
      where: { userId_igdbId: { igdbId, userId } },
      select: { value: true }
    })
  }

  async findAverageRatingOfGame(igdbId: number) {
    return prisma.rating.aggregate({
      where: { igdbId },
      _avg: { value: true },
      _count: { value: true }
    })
  }

  async findManyRating({ pageIndex = 0, limit = 20 } = {}) {
    return prisma.rating.findMany({
      skip: pageIndex * limit,
      take: limit,
      select: {
        user: {
          select: {
            id: true,
            userName: true,
            profilePicture: true
          }
        },
        value: true
      }
    })
  }

  async countRatingsByGame(igdbId: number) {
    return prisma.rating.count({ where: { igdbId } })
  }

  async findRatingDistribution(igdbId: number) {
    return prisma.rating.groupBy({
      by: ['value'],
      where: { igdbId },
      _count: { value: true },
      orderBy: { value: 'asc' }
    })
  }

  async findTopRatedIgdbIds(
    limit: number
  ): Promise<{ igdbId: number; avgRating: number }[]> {
    const results = await prisma.rating.groupBy({
      by: ['igdbId'],
      _avg: { value: true },
      orderBy: { _avg: { value: 'desc' } },
      take: limit
    })
    return results.map(r => ({
      igdbId: r.igdbId,
      avgRating: r._avg.value ?? 0
    }))
  }

  async findIgdbIdsWithRatings(igdbIds: number[]): Promise<Set<number>> {
    const found = new Set<number>()
    for (let i = 0; i < igdbIds.length; i += 5000) {
      const rows = await prisma.rating.findMany({
        where: { igdbId: { in: igdbIds.slice(i, i + 5000) } },
        distinct: ['igdbId'],
        select: { igdbId: true }
      })
      for (const row of rows) found.add(row.igdbId)
    }
    return found
  }

  async getAverageRatingsForGames(
    igdbIds: number[]
  ): Promise<Map<number, number | null>> {
    if (igdbIds.length === 0) return new Map()
    const results = await prisma.rating.groupBy({
      by: ['igdbId'],
      where: { igdbId: { in: igdbIds } },
      _avg: { value: true }
    })
    const map = new Map<number, number | null>()
    for (const r of results) {
      map.set(r.igdbId, r._avg.value)
    }
    return map
  }
}
