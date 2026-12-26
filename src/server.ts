import type { FastifyInstance } from 'fastify'
import { buildApp } from './app'
import { wishlistReleaseJob } from './jobs/wishlist-release.job'
import { wrappedNotificationJob } from './jobs/wrapped-notification.job'
import { wrappedSnapshotJob } from './jobs/wrapped-snapshot.job'
import { startSteamImportWorker } from './workers/steam-import.worker'
import { startPsnImportWorker } from './workers/psn-import.worker'
import { startXboxImportWorker } from './workers/xbox-import.worker'
import closeWithGrace from 'close-with-grace'
import { HealthRepository } from './repositories/health.repository'
import { shutdown } from './shutdown'
import { getAdminCatalogRunService } from './routes/admin-catalog'

const DEFAULT_SHUTDOWN_TIMEOUT_MS = 8_000

const healthRepository = new HealthRepository()

export class Server {
  private static port: number = Number(process.env.PORT) || 3333
  private static host: string = '0.0.0.0'

  public static async start() {
    const app = await buildApp({ healthRepository })
    const workers = [
      startSteamImportWorker(),
      startPsnImportWorker(),
      startXboxImportWorker()
    ]
    const dailyJobs = [
      wishlistReleaseJob(),
      wrappedNotificationJob(),
      wrappedSnapshotJob()
    ]
    this.initGracefulShutdown(app, workers, () => {
      for (const job of dailyJobs) job?.stop()
    })

    await app.listen({
      port: Server.port,
      host: Server.host
    })
    console.log(`🚀 Server running on http://${Server.host}:${Server.port}`)
    for (const job of dailyJobs) job?.start()
  }

  private static initGracefulShutdown(
    app: FastifyInstance,
    workers: Array<{ close: () => Promise<unknown> }>,
    stopJobs: () => void
  ) {
    const configuredDelay = Number(process.env.SHUTDOWN_TIMEOUT_MS)
    closeWithGrace(
      {
        delay:
          configuredDelay > 0 ? configuredDelay : DEFAULT_SHUTDOWN_TIMEOUT_MS
      },
      async ({ err }) => {
        if (err) console.error('Shutting down after error:', err)
        await shutdown({
          before: [
            async () => stopJobs(),
            () => getAdminCatalogRunService().stopAll()
          ],
          app,
          workers,
          connections: [
            () => healthRepository.closeDatabase(),
            () => healthRepository.closeRedis(),
            () => healthRepository.closeQueueConnection()
          ]
        })
      }
    )
  }
}
