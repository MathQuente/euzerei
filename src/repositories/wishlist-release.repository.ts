import { Prisma } from '../database/prisma-client'
import { prisma } from '../database/db'
import { GAME_STATUS } from '../utils/game-status'
import { WISHLIST_STATUS_ID } from '../utils/library-status'

const DAY_SECONDS = 86_400
/** O dia de um lançamento começa à meia-noite de Brasília (UTC-3). */
const BRASILIA_SHIFT_SECONDS = 3 * 60 * 60

export interface ReleaseState {
  igdbId: number
  releaseDate: number | null
  releaseDatePrecision: string | null
  gameStatus: number | null
}

export interface ReleaseWindow {
  /** Dias contados desde 1970 (`floor(release_date / 86400)`). */
  firstDay: number
  lastDay: number
  now: Date
}

/**
 * Instante como `timestamp` sem fuso, em UTC, a partir de segundos. Passar um
 * `Date` ou usar `to_timestamp` deixaria o resultado depender do fuso da sessão.
 */
function utcTimestamp(seconds: Prisma.Sql) {
  return Prisma.sql`(timestamp 'epoch' + (${seconds}) * interval '1 second')`
}

export class WishlistReleaseRepository {
  /** Jogos de listas de desejos sem data ou com data a partir de `since`. */
  findCandidates(since: number) {
    return prisma.$queryRaw<ReleaseState[]>(Prisma.sql`
      SELECT g.igdb_id AS "igdbId",
             g.release_date AS "releaseDate",
             g.release_date_precision AS "releaseDatePrecision",
             g.game_status AS "gameStatus"
      FROM games_cache g
      WHERE (g.release_date IS NULL OR g.release_date >= ${since})
        AND EXISTS (
          SELECT 1 FROM user_games ug
          WHERE ug.igdb_id = g.igdb_id
            AND ug.user_games_status_id = ${WISHLIST_STATUS_ID}
        )
      ORDER BY g.igdb_id
    `)
  }

  async updateReleases(updates: ReleaseState[]): Promise<number> {
    if (updates.length === 0) return 0
    const rows = JSON.stringify(
      updates.map(u => ({
        id: u.igdbId,
        release_date: u.releaseDate,
        precision: u.releaseDatePrecision,
        status: u.gameStatus
      }))
    )
    return prisma.$executeRaw(Prisma.sql`
      UPDATE games_cache gc
      SET release_date = v.release_date,
          release_date_precision = v.precision,
          game_status = v.status
      FROM jsonb_to_recordset(${rows}::jsonb)
        AS v(id int, release_date int, precision text, status int)
      WHERE gc.igdb_id = v.id
    `)
  }

  /**
   * Um aviso por pessoa e jogo que saiu na janela, com data exata, para quem já
   * tinha o jogo nos desejos antes de o dia do lançamento começar. Sem registro
   * anterior no histórico (importação nova, dia anterior à tabela), vale a data
   * em que o jogo entrou na biblioteca.
   */
  createNotifications({ firstDay, lastDay, now }: ReleaseWindow) {
    const nowSeconds = Math.floor(now.getTime() / 1000)
    const releaseDay = Prisma.sql`(g.release_date / ${DAY_SECONDS}::int)`
    const dayStart = Prisma.sql`${releaseDay} * ${DAY_SECONDS}::bigint + ${BRASILIA_SHIFT_SECONDS}::int`

    return prisma.$executeRaw(Prisma.sql`
      INSERT INTO notifications
        (id, user_id, type, dedupe_key, igdb_id, data, created_at)
      SELECT gen_random_uuid()::text,
             ug.user_id,
             'WISHLIST_RELEASED',
             'release:' || g.igdb_id,
             g.igdb_id,
             jsonb_build_object(
               'igdbId', g.igdb_id,
               'name', g.name,
               'slug', g.slug,
               'coverUrl', g.cover_url
             ),
             ${utcTimestamp(Prisma.sql`${nowSeconds}::bigint`)}
      FROM user_games ug
      JOIN games_cache g ON g.igdb_id = ug.igdb_id
      WHERE ug.user_games_status_id = ${WISHLIST_STATUS_ID}
        AND g.release_date_precision = 'day'
        AND (g.game_status IS NULL OR g.game_status NOT IN
             (${GAME_STATUS.CANCELLED}, ${GAME_STATUS.RUMORED}))
        AND ${releaseDay} BETWEEN ${firstDay}::int AND ${lastDay}::int
        AND ug.created_at < ${utcTimestamp(dayStart)}
        -- Um jogo antigo movido para os desejos depois que o dia começou: o
        -- histórico mostra que, naquele instante, o status era outro.
        AND COALESCE((
          SELECT (e.data->>'status')::int
          FROM library_events e
          WHERE e.user_id = ug.user_id
            AND e.entity = 'GAME'
            AND e.row_id = ug.id
            AND e.occurred_at < ${utcTimestamp(dayStart)}
          ORDER BY e.id DESC
          LIMIT 1
        ), ${WISHLIST_STATUS_ID}) = ${WISHLIST_STATUS_ID}
      ON CONFLICT (user_id, dedupe_key) DO NOTHING
    `)
  }
}
