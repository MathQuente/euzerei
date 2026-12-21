import { WrappedSnapshotRepository } from '../repositories/wrapped-snapshot.repository'
import { WRAPPED_FIRST_YEAR } from './wrapped-notification.service'
import { WrappedService } from './wrapped.service'

const BATCH_SIZE = 200

/**
 * O ano a congelar: só em fevereiro (dia de Brasília), sempre o ano que
 * acabou. Em janeiro a retrospectiva ainda recalcula a cada abertura.
 */
export function wrappedFreezeYear(now: Date): number | null {
  const brasilia = new Date(now.getTime() - 3 * 60 * 60 * 1000)
  if (brasilia.getUTCMonth() !== 1) return null
  const year = brasilia.getUTCFullYear() - 1
  return year >= WRAPPED_FIRST_YEAR ? year : null
}

export class WrappedSnapshotService {
  constructor(
    private repository: Pick<
      WrappedSnapshotRepository,
      'pendingUsers' | 'save'
    > = new WrappedSnapshotRepository(),
    private wrapped: Pick<WrappedService, 'compute'> = new WrappedService()
  ) {}

  /** Congela em lotes quem ainda não tem snapshot; repetir não duplica. */
  async run(now: Date) {
    const year = wrappedFreezeYear(now)
    if (year === null) return { year: null, frozen: 0, failed: 0 }

    let frozen = 0
    let failed = 0
    let after: string | null = null
    for (;;) {
      const users = await this.repository.pendingUsers(year, after, BATCH_SIZE)
      if (!users.length) break
      for (const userId of users) {
        try {
          await this.repository.save(
            userId,
            year,
            await this.wrapped.compute(userId, year)
          )
          frozen++
        } catch (error) {
          failed++
          console.error('[WrappedSnapshot] failed', {
            error: error instanceof Error ? error.message : 'unknown error'
          })
        }
      }
      after = users[users.length - 1]
    }
    console.log('[WrappedSnapshot] done', { year, frozen, failed })
    return { year, frozen, failed }
  }
}
