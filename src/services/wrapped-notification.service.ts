import { WrappedNotificationRepository } from '../repositories/wrapped-notification.repository'

/** Primeiro ano com retrospectiva. */
export const WRAPPED_FIRST_YEAR = 2026

/**
 * O ano da retrospectiva a avisar: só em janeiro (dia de Brasília) e sempre o
 * ano que acabou. Fora de janeiro não há o que avisar.
 */
export function wrappedNoticeYear(now: Date): number | null {
  const brasilia = new Date(now.getTime() - 3 * 60 * 60 * 1000)
  if (brasilia.getUTCMonth() !== 0) return null
  const year = brasilia.getUTCFullYear() - 1
  return year >= WRAPPED_FIRST_YEAR ? year : null
}

export class WrappedNotificationService {
  constructor(
    private repository: Pick<
      WrappedNotificationRepository,
      'createForYear'
    > = new WrappedNotificationRepository()
  ) {}

  async run(now: Date) {
    const year = wrappedNoticeYear(now)
    if (year === null) return { year: null, notified: 0 }
    const notified = await this.repository.createForYear(year, now)
    console.log('[WrappedNotice] done', { year, notified })
    return { year, notified }
  }
}
