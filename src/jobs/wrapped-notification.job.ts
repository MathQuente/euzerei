import { WrappedNotificationService } from '../services/wrapped-notification.service'
import { DailyJob } from './daily-scheduler'

/** `DAILY_JOBS=off` desliga, como nas outras rotinas diárias. */
export function wrappedNotificationJob(
  env: NodeJS.ProcessEnv = process.env
): DailyJob | null {
  if (env.DAILY_JOBS === 'off') return null
  const service = new WrappedNotificationService()
  return new DailyJob({
    name: 'wrapped-notifications',
    run: now => service.run(now)
  })
}
