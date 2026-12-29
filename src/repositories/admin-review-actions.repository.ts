import { prisma } from '../database/db'
import { mainReportReason, reasonReportsWhere } from '../utils/review-reason'

export interface ReviewActionAudit {
  actorId: string
  ip: string
  action: string
  target: string
  /** Recebe quantas denúncias a ação fechou e devolve o texto da auditoria (nunca o texto da review). */
  detailFor: (closedReports: number) => string
}

export function writeModerationAudit(
  tx: Pick<typeof prisma, 'auditLog'>,
  audit: ReviewActionAudit,
  closedReports: number
) {
  return tx.auditLog.create({
    data: {
      actorId: audit.actorId,
      action: audit.action,
      area: 'MODERATION',
      target: audit.target,
      detail: audit.detailFor(closedReports),
      ip: audit.ip
    }
  })
}

export class AdminReviewActionsRepository {
  async findTarget(id: string) {
    const review = await prisma.review.findUnique({
      where: { id },
      select: {
        id: true,
        userId: true,
        igdbId: true,
        hiddenAt: true,
        user: { select: { userName: true } }
      }
    })
    if (!review) return null

    const [game, reports] = await prisma.$transaction([
      prisma.gameCache.findUnique({
        where: { igdbId: review.igdbId },
        select: { name: true, slug: true, coverUrl: true }
      }),
      prisma.reviewReport.count({ where: { reviewId: id } })
    ])
    // Só a categoria, nunca quem denunciou.
    const reasons = await prisma.reviewReport.groupBy({
      by: ['reason'],
      where: reasonReportsWhere(id, review.hiddenAt),
      _count: { _all: true }
    })

    return {
      id: review.id,
      userId: review.userId,
      igdbId: review.igdbId,
      hidden: review.hiddenAt !== null,
      handle: review.user.userName,
      gameName: game?.name ?? null,
      slug: game?.slug ?? null,
      coverUrl: game?.coverUrl ?? null,
      reason: mainReportReason(
        reasons.map(row => ({ reason: row.reason, count: row._count._all }))
      ),
      reports
    }
  }

  /**
   * Oculta, fecha as denúncias abertas e grava a auditoria na mesma transação. SQL cru de propósito: `updateMany`
   * do Prisma mexeria em `updated_at`, que é a data da última edição do autor (usada para "editada depois da
   * denúncia"). Devolve false quando outra requisição já ocultou: nesse caso NENHUMA linha de auditoria é gravada.
   */
  hide(id: string, now: Date, audit: ReviewActionAudit): Promise<boolean> {
    return prisma.$transaction(async tx => {
      const changed = await tx.$executeRaw`
        UPDATE reviews SET hidden_at = ${now} WHERE id = ${id} AND hidden_at IS NULL
      `
      if (changed !== 1) return false
      const { count } = await tx.reviewReport.updateMany({
        where: { reviewId: id, resolvedAt: null },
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
        UPDATE reviews SET hidden_at = NULL WHERE id = ${id} AND hidden_at IS NOT NULL
      `
      if (changed !== 1) return false
      await writeModerationAudit(tx, audit, 0)
      return true
    })
  }

  /** "Manter": fecha as denúncias abertas como dispensadas. Sem denúncia aberta não há o que decidir (false). */
  dismiss(id: string, now: Date, audit: ReviewActionAudit): Promise<boolean> {
    return prisma.$transaction(async tx => {
      const { count } = await tx.reviewReport.updateMany({
        where: { reviewId: id, resolvedAt: null },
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

  /** Apaga a review; as denúncias dela vão em cascata. */
  deleteReview(id: string) {
    return prisma.review.delete({ where: { id }, select: { id: true } })
  }
}
