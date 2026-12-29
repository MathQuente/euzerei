import type { Prisma, ReviewReportReason } from '../database/prisma-client'

/** Da mais grave para a menos: decide o empate. */
const BY_WEIGHT: readonly ReviewReportReason[] = [
  'OFFENSE',
  'SPOILER',
  'SPAM',
  'OTHER'
]

/** A categoria mais denunciada, para explicar ao autor uma moderação. */
export function mainReportReason(
  groups: ReadonlyArray<{ reason: ReviewReportReason; count: number }>
): ReviewReportReason | undefined {
  return [...groups].sort(
    (a, b) =>
      b.count - a.count ||
      BY_WEIGHT.indexOf(a.reason) - BY_WEIGHT.indexOf(b.reason)
  )[0]?.reason
}

/**
 * As denúncias que explicam a situação atual: as abertas e, com a análise
 * oculta, as que essa ocultação fechou. As de uma ocultação já desfeita não.
 */
export function reasonReportsWhere(
  reviewId: string,
  hiddenAt: Date | null
): Prisma.ReviewReportWhereInput {
  return { reviewId, ...currentReports(hiddenAt) }
}

export function currentReports(hiddenAt: Date | null) {
  return {
    OR: [
      { resolution: null },
      ...(hiddenAt
        ? [{ resolution: 'HIDDEN' as const, resolvedAt: { gte: hiddenAt } }]
        : [])
    ]
  }
}

export function reportsText(count: number): string {
  return `${count} ${count === 1 ? 'denúncia' : 'denúncias'}`
}
