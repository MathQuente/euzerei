import { Prisma } from '../database/prisma-client'
import { prisma } from '../database/db'

/** Depois disso uma reivindicação sem resultado é considerada abandonada. */
const LEASE_SECONDS = 10 * 60

export class JobRunRepository {
  /**
   * Reivindica o dia num comando só: no deploy duas instâncias convivem e
   * apenas uma pode rodar. Falso se o dia já foi feito ou se outra o tem.
   */
  async claim(name: string, day: string, now: Date): Promise<boolean> {
    const seconds = Math.floor(now.getTime() / 1000)
    const at = (value: number) =>
      Prisma.sql`(timestamp 'epoch' + ${value}::bigint * interval '1 second')`
    const claimed = await prisma.$executeRaw(Prisma.sql`
      INSERT INTO job_runs (name, claimed_at) VALUES (${name}, ${at(seconds)})
      ON CONFLICT (name) DO UPDATE SET claimed_at = EXCLUDED.claimed_at
      WHERE job_runs.last_day IS DISTINCT FROM ${day}
        AND (job_runs.claimed_at IS NULL
             OR job_runs.claimed_at < ${at(seconds - LEASE_SECONDS)})
    `)
    return claimed === 1
  }

  async complete(name: string, day: string) {
    await prisma.jobRun.update({
      where: { name },
      data: { lastDay: day, claimedAt: null }
    })
  }

  async release(name: string) {
    await prisma.jobRun.update({ where: { name }, data: { claimedAt: null } })
  }
}
