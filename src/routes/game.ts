import { FastifyInstance } from 'fastify'
import { ZodTypeProvider } from 'fastify-type-provider-zod'
import { GameService } from '../services/games.service'
import { GameController } from '../controllers/games.controller'
import { RatingRepository } from '../repositories/rating.repository'
import { GameCacheRepository } from '../repositories/game-cache.repository'
import { UserRepository } from '../repositories/users.repository'
import * as GameSchema from '../schemas/game.schema'
import { ErrorSchemas } from '../schemas/error.schema'
import { CacheRepository } from '../repositories/cache.repository'

const IGDB_ROUTE_RATE_LIMIT = { max: 120, timeWindow: '1 minute' }

export async function gameRoutes(app: FastifyInstance) {
  const ratingRepository = new RatingRepository()
  const gameCacheRepository = new GameCacheRepository()
  const userRepository = new UserRepository()
  const cacheRepository = new CacheRepository()
  const gameService = new GameService(
    ratingRepository,
    gameCacheRepository,
    userRepository,
    cacheRepository
  )
  const gameController = new GameController(gameService)
  app.withTypeProvider<ZodTypeProvider>().get(
    '/featured',
    {
      preValidation: [app.tryAuthenticate],
      config: { rateLimit: IGDB_ROUTE_RATE_LIMIT },
      schema: {
        response: {
          200: GameSchema.GetFeaturedGamesResponseSchema,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => gameController.getFeaturedGames(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().get(
    '/comingSoon',
    {
      preValidation: [app.tryAuthenticate],
      config: { rateLimit: IGDB_ROUTE_RATE_LIMIT },
      schema: {
        querystring: GameSchema.ComingSoonQueryStringSchema,
        response: {
          200: GameSchema.GetGamesResponseSchema,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => gameController.getComingSoonGames(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().get(
    '/similarGames/:igdbId',
    {
      preValidation: [app.tryAuthenticate],
      config: { rateLimit: IGDB_ROUTE_RATE_LIMIT },
      schema: {
        params: GameSchema.GameParamsSchema,
        response: {
          200: GameSchema.GetSimilarGamesResponseSchema,
          404: ErrorSchemas.NotFound,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => gameController.getSimilarGames(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().get(
    '/',
    {
      preValidation: [app.tryAuthenticate],
      config: { rateLimit: IGDB_ROUTE_RATE_LIMIT },
      schema: {
        querystring: GameSchema.GameQueryStringSchema,
        response: {
          200: GameSchema.GetGamesResponseSchema,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => gameController.getAllGames(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().get(
    '/slug/:slug',
    {
      schema: {
        params: GameSchema.GameSlugParamsSchema,
        response: {
          200: GameSchema.GetGameResponseSchema,
          404: ErrorSchemas.NotFound
        }
      }
    },
    async (request, reply) => gameController.getGameBySlug(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().get(
    '/:igdbId',
    {
      preValidation: [app.tryAuthenticate],
      schema: {
        params: GameSchema.GameParamsSchema,
        response: {
          200: GameSchema.GetGameResponseSchema,
          404: ErrorSchemas.NotFound
        }
      }
    },
    async (request, reply) => gameController.getGame(request, reply)
  )
}
