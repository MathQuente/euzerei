import { WrappedSnapshotService } from '../services/wrapped-snapshot.service'
import { DailyJob } from './daily-scheduler'

/** `DAILY_JOBS=off` desliga, como nas outras rotinas diárias. */
export function wrappedSnapshotJob(
  env: NodeJS.ProcessEnv = process.env
): DailyJob | null {
  if (env.DAILY_JOBS === 'off') return null
  const service = new WrappedSnapshotService()
  return new DailyJob({
    name: 'wrapped-snapshots',
    run: now => service.run(now)
  })
}
