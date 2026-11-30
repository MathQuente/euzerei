import { WishlistReleaseService } from '../services/wishlist-release.service'
import { DailyJob } from './daily-scheduler'

/** `DAILY_JOBS=off` desliga, para ambientes de teste com um banco copiado. */
export function wishlistReleaseJob(
  env: NodeJS.ProcessEnv = process.env
): DailyJob | null {
  if (env.DAILY_JOBS === 'off') return null
  const service = new WishlistReleaseService()
  return new DailyJob({
    name: 'wishlist-releases',
    run: now => service.run(now)
  })
}
