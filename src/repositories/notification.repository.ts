import { prisma } from '../database/db'
import type { Prisma, NotificationType } from '../database/prisma-client'

export interface NotificationInput {
  userId: string
  type: NotificationType
  /** Única por pessoa: o mesmo acontecimento não gera dois avisos. */
  dedupeKey: string
  actorId?: string
  igdbId?: number
  data: Prisma.InputJsonObject
}

const NOTIFICATION_SELECT = {
  id: true,
  type: true,
  createdAt: true,
  readAt: true,
  data: true,
  actor: { select: { id: true, userName: true, profilePicture: true } }
} as const

export type NotificationRow = Prisma.NotificationGetPayload<{
  select: typeof NOTIFICATION_SELECT
}>

/** Aviso de conta suspensa não aparece nem conta enquanto ela estiver assim. */
const FROM_ACTIVE_ACTOR = [
  { actorId: null },
  { actor: { suspendedAt: null } }
] satisfies Prisma.NotificationWhereInput[]

function visible(userId: string, cutoff: Date): Prisma.NotificationWhereInput {
  return {
    userId,
    createdAt: { gte: cutoff },
    OR: FROM_ACTIVE_ACTOR
  }
}

export class NotificationRepository {
  async create(input: NotificationInput) {
    await prisma.notification.createMany({
      data: [input],
      skipDuplicates: true
    })
  }

  /** Apaga os avisos da mesma origem e grava o novo, de uma vez. */
  async replaceByKeyPrefix(prefix: string, input: NotificationInput) {
    await prisma.$transaction([
      prisma.notification.deleteMany({
        where: { userId: input.userId, dedupeKey: { startsWith: prefix } }
      }),
      prisma.notification.createMany({ data: [input], skipDuplicates: true })
    ])
  }

  async deleteByKeyPrefix(userId: string, prefix: string) {
    await prisma.notification.deleteMany({
      where: { userId, dedupeKey: { startsWith: prefix } }
    })
  }

  countUnread(userId: string, cutoff: Date) {
    return prisma.notification.count({
      where: { ...visible(userId, cutoff), readAt: null }
    })
  }

  findPage(
    userId: string,
    cutoff: Date,
    take: number,
    cursor?: string
  ): Promise<NotificationRow[]> {
    return prisma.notification.findMany({
      where: visible(userId, cutoff),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
      ...(cursor && { cursor: { id: cursor }, skip: 1 }),
      select: NOTIFICATION_SELECT
    })
  }

  async deleteOlderThan(userId: string, cutoff: Date) {
    await prisma.notification.deleteMany({
      where: { userId, createdAt: { lt: cutoff } }
    })
  }

  /** Limpeza diária, de todas as contas. */
  async deleteAllOlderThan(cutoff: Date) {
    const { count } = await prisma.notification.deleteMany({
      where: { createdAt: { lt: cutoff } }
    })
    return count
  }

  async markReadByIds(userId: string, ids: string[], readAt: Date) {
    await prisma.notification.updateMany({
      where: { userId, id: { in: ids }, readAt: null, OR: FROM_ACTIVE_ACTOR },
      data: { readAt }
    })
  }

  async markReadBefore(userId: string, before: Date, readAt: Date) {
    await prisma.notification.updateMany({
      where: {
        userId,
        createdAt: { lte: before },
        readAt: null,
        OR: FROM_ACTIVE_ACTOR
      },
      data: { readAt }
    })
  }

  /** O que mudou na biblioteca desde um instante (histórico dos gatilhos). */
  libraryChanges(userId: string, since: Date) {
    return prisma.libraryEvent.findMany({
      where: {
        userId,
        occurredAt: { gte: since },
        kind: { not: 'BASELINE' },
        entity: { in: ['GAME', 'PLATFORM'] }
      },
      select: { igdbId: true, entity: true, kind: true, data: true }
    })
  }
}
