import fastify, { FastifyInstance } from 'fastify'
import fastifyHelmet from '@fastify/helmet'
import fastifyRateLimit from '@fastify/rate-limit'
import { redis } from './database/redis'
import {
  RATE_LIMIT_NAMESPACE,
  createHybridRateLimitStore
} from './utils/hybrid-rate-limit-store'
import { setupZodTypeProvider } from './utils/validator-compiler'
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
import { panelAuthRoutes } from './routes/panel-auth'
import { adminRoutes } from './routes/admin'
import { completionSuggestionRoutes } from './routes/completion-suggestions'
import { errorHandler } from './error-handler'
import { userGameStatusRoutes } from './routes/userGameStatus'
import fastifyOauth2, { FastifyOAuth2Options } from '@fastify/oauth2'
import { HealthRepository } from './repositories/health.repository'
import { healthRoutes } from './routes/health'
import { registerOriginGuard } from './origin-guard'
import { sendProblem } from './utils/problem'
import { isSessionBound } from './utils/session-bound'
import { registerApiDocsPage, registerOpenApi } from './openapi'

function parseTrustProxy(value: string | undefined): boolean | number | string {
  if (!value || value === 'false') return false
  if (value === 'true') return true
  if (/^\d+$/.test(value)) return Number(value)
  return value
}

function getRequiredEnv(name: string): string {
  const value = process.env[name]
  if (!value) {
    throw new Error(`${name} environment variable is required`)
  }
  return value
}

async function initOAuth2(app: FastifyInstance) {
  const googleOAuth2Options: FastifyOAuth2Options = {
    name: 'googleOAuth2',
    credentials: {
      client: {
        id: getRequiredEnv('GOOGLE_CLIENT_ID'),
        secret: getRequiredEnv('GOOGLE_CLIENT_SECRET')
      },
      auth: fastifyOauth2.GOOGLE_CONFIGURATION
    },
    callbackUri: getRequiredEnv('GOOGLE_OAUTH_CALLBACK_URL'),
    scope: ['openid', 'email', 'profile']
  }

  await app.register(fastifyOauth2, googleOAuth2Options)

  const discordOAuth2Options: FastifyOAuth2Options = {
    name: 'discordOAuth2',
    credentials: {
      client: {
        id: getRequiredEnv('DISCORD_CLIENT_ID'),
        secret: getRequiredEnv('DISCORD_CLIENT_SECRET')
      },
      auth: {
        authorizeHost: 'https://discord.com',
        authorizePath: '/api/oauth2/authorize',
        tokenHost: 'https://discord.com',
        tokenPath: '/api/oauth2/token'
      }
    },
    callbackUri: getRequiredEnv('DISCORD_OAUTH_CALLBACK_URL'),
    scope: ['identify', 'email']
  }

  await app.register(fastifyOauth2, discordOAuth2Options)
}

function initRoutes(app: FastifyInstance, healthRepository: HealthRepository) {
  app.register(healthRoutes, {
    checks: {
      database: () => healthRepository.checkDatabase(),
      redis: () => healthRepository.checkRedis()
    }
  })
  app.register(authRoutes, { prefix: '/auth' })
  app.register(userRoutes, { prefix: '/users' })
  app.register(gameRoutes, { prefix: '/games' })
  app.register(ratingRoutes, { prefix: '/rating' })
  app.register(reviewRoutes, { prefix: '/reviews' })
  app.register(completionSuggestionRoutes, {
    prefix: '/users/suggestions'
  })
  app.register(steamRoutes, { prefix: '/users/steam' })
  app.register(psnRoutes, { prefix: '/users/psn' })
  app.register(xboxRoutes, { prefix: '/users/xbox' })
  app.register(userGameStatusRoutes, { prefix: '/status' })
  app.register(followRoutes, { prefix: '/follows' })
  app.register(listRoutes)
  app.register(notificationRoutes, { prefix: '/notifications' })
  app.register(wrappedRoutes, { prefix: '/users/me/retrospectiva' })
  app.register(panelAuthRoutes, { prefix: '/panel/auth' })
  app.register(adminRoutes, { prefix: '/admin' })
}

async function initRateLimit(app: FastifyInstance) {
  await app.register(fastifyRateLimit, {
    max: 300,
    timeWindow: '1 minute',
    // Limite geral na memória; rotas com limite próprio seguem no Redis (ver o store).
    store: createHybridRateLimitStore(redis),
    // Tamanho do LRU dos contadores em memória (o padrão é 5000 IPs distintos por janela).
    cache: 50_000,
    nameSpace: RATE_LIMIT_NAMESPACE
  })
}

async function initSecurityHeaders(app: FastifyInstance) {
  await app.register(fastifyHelmet)

  app.addHook('onSend', async (request, reply) => {
    const sessionBound = isSessionBound(request.url, request.cookies)

    if (sessionBound && !reply.hasHeader('Cache-Control')) {
      reply.header('Cache-Control', 'no-store')
    }
  })
}

function initOriginGuard(app: FastifyInstance) {
  const enabled = registerOriginGuard(app, {
    secret: process.env.ORIGIN_SECRET
  })
  if (!enabled && process.env.NODE_ENV === 'production') {
    console.warn(
      'ORIGIN_SECRET is not set: the API accepts requests that skip the proxy.'
    )
  }
}

function initErrorHandler(app: FastifyInstance) {
  app.setErrorHandler(errorHandler)
  app.setNotFoundHandler((_request, reply) =>
    sendProblem(reply, 404, { message: 'Not found' })
  )
}

function apiDocsEnabled() {
  return (
    process.env.API_DOCS === 'true' && process.env.NODE_ENV !== 'production'
  )
}

export async function buildApp({
  healthRepository = new HealthRepository(),
  openapi = false
} = {}) {
  const app = fastify({
    trustProxy: parseTrustProxy(process.env.TRUST_PROXY) as boolean | string
  })

  setupZodTypeProvider(app)
  initErrorHandler(app)
  await initSecurityHeaders(app)
  initOriginGuard(app)

  Jwt.initSetup(app)

  await initOAuth2(app)
  await initRateLimit(app)
  const docsPage = apiDocsEnabled()
  if (openapi || docsPage) await registerOpenApi(app)
  if (docsPage) await registerApiDocsPage(app)
  initRoutes(app, healthRepository)

  return app
}
