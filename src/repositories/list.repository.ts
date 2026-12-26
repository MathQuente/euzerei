import { Prisma } from '../database/prisma-client'
import { prisma } from '../database/db'
import {
  LIST_COVERS,
  MAX_LIST_ITEMS,
  MAX_LISTS_PER_USER
} from '../utils/game-list'
import { PLAYED_STATUS_ID } from '../utils/library-status'

export interface ListData {
  title: string
  description: string | null
  ranked: boolean
  visibility: 'PUBLIC' | 'PRIVATE'
}

export interface ListItemData {
  igdbId: number
  note: string | null
}

const publicWhere = {
  visibility: 'PUBLIC',
  hiddenAt: null,
  items: { some: {} }
} as const

/** Trava a lista do dono até o fim da transação; `null` se não for dele. */
async function lockList(
  tx: Prisma.TransactionClient,
  listId: string,
  userId: string
) {
  const [row] = await tx.$queryRaw<{ version: number }[]>`
    SELECT version FROM game_lists
    WHERE id = ${listId} AND user_id = ${userId}
    FOR UPDATE`
  return row ?? null
}

export class ListRepository {
  /** `null` quando o usuário já está no limite de listas. */
  async create(userId: string, data: ListData) {
    return prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`
      const count = await tx.gameList.count({ where: { userId } })
      if (count >= MAX_LISTS_PER_USER) return null
      return tx.gameList.create({
        data: { ...data, userId },
        select: { id: true }
      })
    })
  }

  async findById(id: string) {
    return prisma.gameList.findUnique({
      where: { id },
      include: {
        user: { select: { id: true, userName: true } },
        items: { orderBy: { position: 'asc' } }
      }
    })
  }

  async findPage(
    userId: string,
    {
      publicOnly,
      skip,
      take
    }: { publicOnly: boolean; skip: number; take: number }
  ) {
    const where = { userId, ...(publicOnly ? publicWhere : {}) }
    const [total, lists] = await Promise.all([
      prisma.gameList.count({ where }),
      prisma.gameList.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        skip,
        take,
        include: {
          items: {
            orderBy: { position: 'asc' },
            take: LIST_COVERS,
            select: { igdbId: true }
          },
          _count: { select: { items: true } }
        }
      })
    ])
    return { total, lists }
  }

  async findListsContaining(listIds: string[], igdbId: number) {
    const rows = await prisma.gameListItem.findMany({
      where: { listId: { in: listIds }, igdbId },
      select: { listId: true }
    })
    return new Set(rows.map(row => row.listId))
  }

  async isOwner(listId: string, userId: string): Promise<boolean> {
    return (await prisma.gameList.count({ where: { id: listId, userId } })) > 0
  }

  async findGames(igdbIds: number[]) {
    return prisma.gameCache.findMany({
      where: { igdbId: { in: igdbIds } },
      select: { igdbId: true, name: true, slug: true, coverUrl: true }
    })
  }

  async findRatings(userId: string, igdbIds: number[]) {
    return prisma.rating.findMany({
      where: { userId, igdbId: { in: igdbIds } },
      select: { igdbId: true, value: true }
    })
  }

  async findPlayedIds(userId: string, igdbIds: number[]) {
    const rows = await prisma.userGame.findMany({
      where: {
        userId,
        igdbId: { in: igdbIds },
        userGamesStatusId: PLAYED_STATUS_ID
      },
      select: { igdbId: true }
    })
    return rows.map(row => row.igdbId)
  }

  async save(
    listId: string,
    userId: string,
    version: number,
    data: ListData,
    items: ListItemData[]
  ): Promise<'saved' | 'missing' | 'stale'> {
    return prisma.$transaction(async tx => {
      const list = await lockList(tx, listId, userId)
      if (!list) return 'missing'
      if (list.version !== version) return 'stale'

      const previous = await tx.gameListItem.findMany({
        where: { listId },
        select: { igdbId: true, createdAt: true }
      })
      const addedAt = new Map(previous.map(i => [i.igdbId, i.createdAt]))

      await tx.gameList.update({
        where: { id: listId },
        data: { ...data, version: { increment: 1 } }
      })
      await tx.gameListItem.deleteMany({ where: { listId } })
      await tx.gameListItem.createMany({
        data: items.map((item, position) => ({
          ...item,
          listId,
          position,
          createdAt: addedAt.get(item.igdbId)
        }))
      })
      return 'saved'
    })
  }

  async addItem(
    listId: string,
    userId: string,
    igdbId: number
  ): Promise<'added' | 'missing' | 'full' | 'present'> {
    return prisma.$transaction(async tx => {
      if (!(await lockList(tx, listId, userId))) return 'missing'

      const present = await tx.gameListItem.findUnique({
        where: { listId_igdbId: { listId, igdbId } },
        select: { id: true }
      })
      if (present) return 'present'

      const { _count, _max } = await tx.gameListItem.aggregate({
        where: { listId },
        _count: true,
        _max: { position: true }
      })
      if (_count >= MAX_LIST_ITEMS) return 'full'

      await tx.gameListItem.create({
        data: { listId, igdbId, position: (_max.position ?? -1) + 1 }
      })
      await tx.gameList.update({
        where: { id: listId },
        data: { version: { increment: 1 } }
      })
      return 'added'
    })
  }

  async removeItem(
    listId: string,
    userId: string,
    igdbId: number
  ): Promise<boolean> {
    return prisma.$transaction(async tx => {
      if (!(await lockList(tx, listId, userId))) return false

      const { count } = await tx.gameListItem.deleteMany({
        where: { listId, igdbId }
      })
      if (count > 0) {
        await tx.gameList.update({
          where: { id: listId },
          data: { version: { increment: 1 } }
        })
      }
      return true
    })
  }

  async delete(listId: string, userId: string): Promise<boolean> {
    const { count } = await prisma.gameList.deleteMany({
      where: { id: listId, userId }
    })
    return count > 0
  }
}
