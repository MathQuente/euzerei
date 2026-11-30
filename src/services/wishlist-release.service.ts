import {
  WishlistReleaseRepository,
  type ReleaseState
} from '../repositories/wishlist-release.repository'
import { NotificationRepository } from '../repositories/notification.repository'
import { IGDBService } from './igdb.service'
import { NOTIFICATION_RETENTION_MS } from './notification.service'
import { startOfBrasiliaDay } from '../utils/brasilia-time'
import { classifyReleaseDateChange } from '../utils/release-date-change'
import { releaseDatePrecision } from '../utils/release-precision'

const DAY_MS = 24 * 60 * 60 * 1000
const DAY_SECONDS = DAY_MS / 1000
/** Dias passados ainda avisados: recupera o tempo em que a API ficou fora. */
const CATCH_UP_DAYS = 3
/** Jogos com data até este tanto no passado ainda são reconferidos. */
const RECHECK_DAYS = 30

type ReleaseInfo = Awaited<
  ReturnType<typeof IGDBService.getReleaseInfoWithDatesByIds>
>

export class WishlistReleaseService {
  constructor(
    private releases: Pick<
      WishlistReleaseRepository,
      'findCandidates' | 'updateReleases' | 'createNotifications'
    > = new WishlistReleaseRepository(),
    private notifications: Pick<
      NotificationRepository,
      'deleteAllOlderThan'
    > = new NotificationRepository(),
    private igdb: Pick<
      typeof IGDBService,
      'getReleaseInfoWithDatesByIds'
    > = IGDBService
  ) {}

  /**
   * Limpa avisos antigos, reconfere no IGDB as datas dos desejos e avisa o que
   * saiu. Se o IGDB falhar, nenhum aviso nem data é gravado e a rotina tenta de
   * novo; a limpeza vem antes para não depender dele.
   */
  async run(now: Date) {
    // "Hoje" é o dia de Brasília, como no contador da tela.
    const today = Math.floor(startOfBrasiliaDay(now).getTime() / DAY_MS)

    const purged = await this.notifications.deleteAllOlderThan(
      new Date(now.getTime() - NOTIFICATION_RETENTION_MS)
    )
    const candidates = await this.releases.findCandidates(
      (today - RECHECK_DAYS) * DAY_SECONDS
    )
    const fresh = await this.igdb.getReleaseInfoWithDatesByIds(
      candidates.map(candidate => candidate.igdbId)
    )
    const updated = await this.releases.updateReleases(
      releaseUpdates(candidates, fresh, Math.floor(now.getTime() / 1000))
    )
    const notified = await this.releases.createNotifications({
      firstDay: today - CATCH_UP_DAYS,
      lastDay: today,
      now
    })

    const summary = {
      checked: candidates.length,
      updated,
      notified,
      purged
    }
    console.log('[WishlistReleases] done', summary)
    return summary
  }
}

/** Só as linhas do cache que precisam mudar. */
function releaseUpdates(
  candidates: ReleaseState[],
  fresh: ReleaseInfo,
  nowEpoch: number
): ReleaseState[] {
  return candidates.flatMap(cached => {
    const info = fresh.get(cached.igdbId)
    if (!info) return []

    const { newReleaseDate } = classifyReleaseDateChange({
      cacheReleaseDate: cached.releaseDate,
      igdbReleaseDate: info.releaseDate,
      igdbGameStatus: info.gameStatus,
      cacheGameStatus: cached.gameStatus,
      nowEpoch
    })
    const sameDate = newReleaseDate === cached.releaseDate
    const precision =
      newReleaseDate === info.releaseDate
        ? releaseDatePrecision(newReleaseDate ?? undefined, info.releaseDates)
        : undefined
    // O IGDB tirou a data e ela foi mantida: deixa de ser exata, senão o jogo
    // seria anunciado como lançado num dia que já não existe.
    const dropped = info.releaseDate === null && newReleaseDate !== null
    const next: ReleaseState = {
      igdbId: cached.igdbId,
      releaseDate: newReleaseDate,
      // Sem informação nova, a precisão guardada vale enquanto a data for a mesma.
      releaseDatePrecision: dropped
        ? 'tbd'
        : (precision ?? (sameDate ? cached.releaseDatePrecision : null)),
      gameStatus: info.gameStatus
    }
    const changed =
      !sameDate ||
      next.releaseDatePrecision !== cached.releaseDatePrecision ||
      next.gameStatus !== cached.gameStatus
    return changed ? [next] : []
  })
}
