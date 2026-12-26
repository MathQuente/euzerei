import fastify, { FastifyInstance } from 'fastify'
import fastifyHelmet from '@fastify/helmet'
import fastifyRateLimit from '@fastify/rate-limit'
import { redis } from './database/redis'
import {
  RATE_LIMIT_NAMESPACE,
  createHybridRateLimitStore
} from './utils/hybrid-rate-limit-store'
import {
  serializerCompiler,
  validatorCompiler
} from 'fastify-type-provider-zod'
import { Jwt } from './jwt'
import { authRoutes } from './routes/auth'
import { userRoutes } from './routes/users'
import { gameRoutes } from './routes/game'
import { ratingRoutes } from './routes/rating'
import { reviewRoutes } from './routes/review'
import { steamRoutes } from './routes/steam'
import { psnRoutes } from './routes/psn'
import { xboxRoutes } from './routes/xbox'
import { followRoutes } from './routes/follow'
import { listRoutes } from './routes/lists'
import { notificationRoutes } from './routes/notifications'
import { wrappedRoutes } from './routes/wrapped'
import { wishlistReleaseJob } from './jobs/wishlist-release.job'
import { wrappedNotificationJob } from './jobs/wrapped-notification.job'
import { wrappedSnapshotJob } from './jobs/wrapped-snapshot.job'
import { panelAuthRoutes } from './routes/panel-auth'
import { adminRoutes } from './routes/admin'
import { completionSuggestionRoutes } from './routes/completion-suggestions'
import { errorHandler } from './error-handler'
import { userGameStatusRoutes } from './routes/userGameStatus'
import fastifyOauth2, { FastifyOAuth2Options } from '@fastify/oauth2'
import { startSteamImportWorker } from './workers/steam-import.worker'
import { startPsnImportWorker } from './workers/psn-import.worker'
import { startXboxImportWorker } from './workers/xbox-import.worker'
import closeWithGrace from 'close-with-grace'
import { HealthRepository } from './repositories/health.repository'
import { healthRoutes } from './routes/health'
import { registerOriginGuard } from './origin-guard'
import { shutdown } from './shutdown'
import { getAdminCatalogRunService } from './routes/admin-catalog'
import { sendProblem } from './utils/problem'
import { isSessionBound } from './utils/session-bound'

const DEFAULT_SHUTDOWN_TIMEOUT_MS = 8_000

const healthRepository = new HealthRepository()

function parseTrustProxy(value: string | undefined): boolean | number | string {
  if (!value || value === 'false') return false
  if (value === 'true') return true
  if (/^\d+$/.test(value)) return Number(value)
  return value
}

export class Server {
  private static app: FastifyInstance = fastify({
    trustProxy: parseTrustProxy(process.env.TRUST_PROXY) as boolean | string
  })
  private static port: number = Number(process.env.PORT) || 3333
  private static host: string = '0.0.0.0'

  private static getRequiredEnv(name: string): string {
    const value = process.env[name]
    if (!value) {
      throw new Error(`${name} environment variable is required`)
    }
    return value
  }

  public static async start() {
    this.setupZodTypeProvider()
    this.initErrorHandler()
    await this.initSecurityHeaders()
    this.initOriginGuard()

    Jwt.initSetup(this.app)

    await this.initOAuth2()
    await this.initRateLimit()
    this.initRoutes()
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
    this.initGracefulShutdown(workers, () => {
      for (const job of dailyJobs) job?.stop()
    })

    await this.app.listen({
      port: Server.port,
      host: Server.host
    })
    console.log(`🚀 Server running on http://${Server.host}:${Server.port}`)
    for (const job of dailyJobs) job?.start()
  }

  private static initGracefulShutdown(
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
          app: this.app,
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

  private static setupZodTypeProvider() {
    this.app.setValidatorCompiler(validatorCompiler)
    this.app.setSerializerCompiler(serializerCompiler)
  }

  private static async initOAuth2() {
    const googleOAuth2Options: FastifyOAuth2Options = {
      name: 'googleOAuth2',
      credentials: {
        client: {
          id: this.getRequiredEnv('GOOGLE_CLIENT_ID'),
          secret: this.getRequiredEnv('GOOGLE_CLIENT_SECRET')
        },
        auth: fastifyOauth2.GOOGLE_CONFIGURATION
      },
      callbackUri: this.getRequiredEnv('GOOGLE_OAUTH_CALLBACK_URL'),
      scope: ['openid', 'email', 'profile']
    }

    await this.app.register(fastifyOauth2, googleOAuth2Options)

    const discordOAuth2Options: FastifyOAuth2Options = {
      name: 'discordOAuth2',
      credentials: {
        client: {
          id: this.getRequiredEnv('DISCORD_CLIENT_ID'),
          secret: this.getRequiredEnv('DISCORD_CLIENT_SECRET')
        },
        auth: {
          authorizeHost: 'https://discord.com',
          authorizePath: '/api/oauth2/authorize',
          tokenHost: 'https://discord.com',
          tokenPath: '/api/oauth2/token'
        }
      },
      callbackUri: this.getRequiredEnv('DISCORD_OAUTH_CALLBACK_URL'),
      scope: ['identify', 'email']
    }

    await this.app.register(fastifyOauth2, discordOAuth2Options)
  }

  private static initRoutes() {
    this.app.register(healthRoutes, {
      checks: {
        database: () => healthRepository.checkDatabase(),
        redis: () => healthRepository.checkRedis()
      }
    })
    this.app.register(authRoutes, { prefix: '/auth' })
    this.app.register(userRoutes, { prefix: '/users' })
    this.app.register(gameRoutes, { prefix: '/games' })
    this.app.register(ratingRoutes, { prefix: '/rating' })
    this.app.register(reviewRoutes, { prefix: '/reviews' })
    this.app.register(completionSuggestionRoutes, {
      prefix: '/users/suggestions'
    })
    this.app.register(steamRoutes, { prefix: '/users/steam' })
    this.app.register(psnRoutes, { prefix: '/users/psn' })
    this.app.register(xboxRoutes, { prefix: '/users/xbox' })
    this.app.register(userGameStatusRoutes, { prefix: '/status' })
    this.app.register(followRoutes, { prefix: '/follows' })
    this.app.register(listRoutes)
    this.app.register(notificationRoutes, { prefix: '/notifications' })
    this.app.register(wrappedRoutes, { prefix: '/users/me/retrospectiva' })
    this.app.register(panelAuthRoutes, { prefix: '/panel/auth' })
    this.app.register(adminRoutes, { prefix: '/admin' })
  }

  private static async initRateLimit() {
    await this.app.register(fastifyRateLimit, {
      max: 300,
      timeWindow: '1 minute',
      // Limite geral na memória; rotas com limite próprio seguem no Redis (ver o store).
      store: createHybridRateLimitStore(redis),
      // Tamanho do LRU dos contadores em memória (o padrão é 5000 IPs distintos por janela).
      cache: 50_000,
      nameSpace: RATE_LIMIT_NAMESPACE
    })
  }

  private static async initSecurityHeaders() {
    await this.app.register(fastifyHelmet)

    this.app.addHook('onSend', async (request, reply) => {
      const sessionBound = isSessionBound(request.url, request.cookies)

      if (sessionBound && !reply.hasHeader('Cache-Control')) {
        reply.header('Cache-Control', 'no-store')
      }
    })
  }

  private static initOriginGuard() {
    const enabled = registerOriginGuard(this.app, {
      secret: process.env.ORIGIN_SECRET
    })
    if (!enabled && process.env.NODE_ENV === 'production') {
      console.warn(
        'ORIGIN_SECRET is not set: the API accepts requests that skip the proxy.'
      )
    }
  }

  private static initErrorHandler() {
    this.app.setErrorHandler(errorHandler)
    this.app.setNotFoundHandler((_request, reply) =>
      sendProblem(reply, 404, { message: 'Not found' })
    )
  }
}
