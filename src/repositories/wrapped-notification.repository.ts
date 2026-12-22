import { Prisma } from '../database/prisma-client'
import { prisma } from '../database/db'
import { PLAYED_STATUS_ID } from '../utils/library-status'
import { completedInYear } from './wrapped.repository'

export class WrappedNotificationRepository {
  /**
   * Um aviso por pessoa que zerou algum jogo no ano (dia de Brasília, a mesma
   * regra da retrospectiva). Rodar de novo não duplica: a chave do aviso é
   * única por pessoa e ano. Contas suspensas ficam de fora.
   */
  createForYear(year: number, now: Date) {
    const nowSeconds = Math.floor(now.getTime() / 1000)
    return prisma.$executeRaw(Prisma.sql`
      INSERT INTO notifications
        (id, user_id, type, dedupe_key, data, created_at)
      SELECT gen_random_uuid()::text,
             p.user_id,
             'WRAPPED_READY',
             ${`wrapped:${year}`},
             jsonb_build_object('year', ${year}::int),
             (timestamp 'epoch' + ${nowSeconds}::bigint * interval '1 second')
      FROM (
        SELECT DISTINCT ug.user_id
        FROM user_games ug
        WHERE ug.user_games_status_id = ${PLAYED_STATUS_ID}
          AND ${completedInYear(year)}
      ) p
      JOIN users u ON u.id = p.user_id AND u.suspended_at IS NULL
      ON CONFLICT (user_id, dedupe_key) DO NOTHING
    `)
  }
}
