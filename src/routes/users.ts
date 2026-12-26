import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { ZodTypeProvider } from 'fastify-type-provider-zod'

import * as UserSchema from '../schemas/user.schema'
import * as FollowSchema from '../schemas/follow.schema'
import { UserRepository } from '../repositories/users.repository'
import { UserService } from '../services/users.service'
import { UserController } from '../controllers/users.controller'
import { RatingRepository } from '../repositories/rating.repository'
import { GameCacheRepository } from '../repositories/game-cache.repository'
import { GameCacheService } from '../services/game-cache.service'
import { FollowRepository } from '../repositories/follow.repository'
import { ErrorSchemas } from '../schemas/error.schema'
import { RecentAuthService } from '../services/recent-auth.service'
import { UserGamePlatformRepository } from '../repositories/user-game-platform.repository'
import { UserGamePlatformService } from '../services/user-game-platform.service'
import { sendProblem } from '../utils/problem'
import { userRateLimit } from '../utils/user-rate-limit'
import { UserGamePlatformController } from '../controllers/user-game-platform.controller'

export async function userRoutes(app: FastifyInstance) {
  const userRepository = new UserRepository()
  const ratingRepository = new RatingRepository()
  const gameCacheRepository = new GameCacheRepository()
  const gameCacheService = new GameCacheService(gameCacheRepository)
  const followRepository = new FollowRepository()
  const userService = new UserService(
    userRepository,
    ratingRepository,
    gameCacheService,
    followRepository
  )
  const userController = new UserController(userService)
  const recentAuthService = new RecentAuthService()

  const requireRecentAuth = async (
    request: FastifyRequest,
    reply: FastifyReply
  ) => {
    if (!(await recentAuthService.isRecent(request.user.userId))) {
      return sendProblem(reply, 403, {
        status: 'reauth_required',
        message: 'Entre novamente para confirmar esta ação.'
      })
    }
  }
  const userGamePlatformService = new UserGamePlatformService(
    new UserGamePlatformRepository(),
    userRepository
  )
  const userGamePlatformController = new UserGamePlatformController(
    userGamePlatformService
  )

  const platformResponses = {
    200: UserSchema.UserGamePlatformsResponseSchema,
    400: ErrorSchemas.BadRequest,
    404: ErrorSchemas.NotFound,
    500: ErrorSchemas.InternalServerError
  }

  app.withTypeProvider<ZodTypeProvider>().post(
    '/image-upload-signature',
    {
      preValidation: [app.authenticate],
      config: { rateLimit: userRateLimit('image-upload', 10) },
      schema: {
        response: {
          200: UserSchema.ImageUploadSignatureResponseSchema,
          503: ErrorSchemas.InternalServerError,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) =>
      userController.createImageUploadSignature(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().get(
    '/platforms/:igdbId',
    {
      preValidation: [app.authenticate],
      schema: {
        params: UserSchema.UserGameParamsSchema,
        response: platformResponses
      }
    },
    async (request, reply) =>
      userGamePlatformController.getPlatforms(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().put(
    '/platforms/:igdbId/:platform/:console',
    {
      preValidation: [app.authenticate],
      schema: {
        params: UserSchema.UserGamePlatformParamsSchema,
        response: platformResponses
      }
    },
    async (request, reply) =>
      userGamePlatformController.addPlatform(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().patch(
    '/platforms/:igdbId/:platform/:console',
    {
      preValidation: [app.authenticate],
      schema: {
        body: UserSchema.UserGamePlatformUpdateBodySchema,
        params: UserSchema.UserGamePlatformParamsSchema,
        response: platformResponses
      }
    },
    async (request, reply) =>
      userGamePlatformController.updatePlatform(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().delete(
    '/platforms/:igdbId/:platform/:console',
    {
      preValidation: [app.authenticate],
      schema: {
        params: UserSchema.UserGamePlatformParamsSchema,
        response: platformResponses
      }
    },
    async (request, reply) =>
      userGamePlatformController.removePlatform(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().get(
    '/me',
    {
      preValidation: [app.authenticate],
      schema: {
        response: {
          200: UserSchema.GetMeResponseSchema,
          404: ErrorSchemas.NotFound,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => userController.getMe(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().get(
    '/handle-available',
    {
      preValidation: [app.authenticate],
      schema: {
        querystring: UserSchema.HandleAvailableQuerySchema,
        response: {
          200: UserSchema.HandleAvailableResponseSchema,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => userController.checkHandle(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().get(
    '/:userId',
    {
      schema: {
        querystring: UserSchema.QueryStringSchema,
        params: UserSchema.UserParamsSchema,
        response: {
          200: UserSchema.GetUserResponseSchema,
          404: ErrorSchemas.NotFound,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => userController.getUser(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().get(
    '/:userId/games',
    {
      schema: {
        params: UserSchema.UserParamsSchema,
        querystring: UserSchema.QueryStringSchema,
        response: {
          200: UserSchema.GetAllUserGamesResponseSchema,
          404: ErrorSchemas.NotFound,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => userController.getPublicUserGames(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().get(
    '/:userId/favorites',
    {
      schema: {
        params: UserSchema.UserParamsSchema,
        response: {
          200: UserSchema.GetFavoritesResponseSchema,
          404: ErrorSchemas.NotFound,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => userController.getFavorites(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().put(
    '/favorites',
    {
      preValidation: [app.authenticate],
      schema: {
        body: UserSchema.SetFavoritesBodySchema,
        response: {
          200: UserSchema.GetFavoritesResponseSchema,
          400: ErrorSchemas.BadRequest,
          404: ErrorSchemas.NotFound,
          409: ErrorSchemas.BadRequest,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => userController.setFavorites(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().get(
    '/:userId/followers',
    {
      schema: {
        params: UserSchema.UserParamsSchema,
        response: {
          200: FollowSchema.GetFollowersResponseSchema,
          404: ErrorSchemas.NotFound,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => userController.getUserFollowers(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().get(
    '/:userId/following',
    {
      schema: {
        params: UserSchema.UserParamsSchema,
        response: {
          200: FollowSchema.GetFollowingResponseSchema,
          404: ErrorSchemas.NotFound,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => userController.getUserFollowing(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().get(
    '/',
    {
      schema: {
        querystring: UserSchema.QueryStringSchema,
        response: {
          200: UserSchema.GetAllUsersResponseSchema,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => userController.getUsers(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().post(
    '/games/:igdbId',
    {
      preValidation: [app.authenticate],
      schema: {
        body: UserSchema.UserGameBodySchema,
        params: UserSchema.UserGameParamsSchema,
        response: {
          201: UserSchema.AddGameResponseSchema,
          404: ErrorSchemas.NotFound,
          409: ErrorSchemas.BadRequest,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) =>
      userController.addGameToUserLibrary(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().delete(
    '/games/:igdbId',
    {
      preValidation: [app.authenticate],
      schema: {
        params: UserSchema.UserGameParamsSchema,
        response: {
          200: UserSchema.RemoveGameResponseSchema,
          404: ErrorSchemas.NotFound,
          409: ErrorSchemas.BadRequest,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => userController.removeGame(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().patch(
    '/gameStatus/:igdbId',
    {
      preValidation: [app.authenticate],
      schema: {
        body: UserSchema.UserGameBodySchema,
        params: UserSchema.UserGameParamsSchema,
        response: {
          200: UserSchema.UpdateUserGameStatusResponseSchema,
          400: ErrorSchemas.BadRequest,
          404: ErrorSchemas.NotFound,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => userController.updateGame(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().get(
    '/gameStatus/:igdbId',
    {
      preValidation: [app.authenticate],
      schema: {
        params: UserSchema.UserGameParamsSchema,
        response: {
          200: UserSchema.GetUserGameStatusResponse,
          404: ErrorSchemas.NotFound,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => userController.getUserGameStatus(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().put(
    '/endless/:igdbId',
    {
      preValidation: [app.authenticate],
      schema: {
        params: UserSchema.UserGameParamsSchema,
        body: UserSchema.UserGameEndlessBodySchema,
        response: {
          200: UserSchema.UpdateUserGameEndlessResponseSchema,
          404: ErrorSchemas.NotFound,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => userController.setEndless(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().put(
    '/hundred-percent/:igdbId',
    {
      preValidation: [app.authenticate],
      schema: {
        params: UserSchema.UserGameParamsSchema,
        body: UserSchema.UserGameHundredPercentBodySchema,
        response: {
          200: UserSchema.UpdateUserGameHundredPercentResponseSchema,
          404: ErrorSchemas.NotFound,
          409: ErrorSchemas.BadRequest,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => userController.setHundredPercent(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().get(
    '/roulette',
    {
      preValidation: [app.authenticate],
      schema: {
        querystring: UserSchema.RouletteQueryStringSchema,
        response: {
          200: UserSchema.GetRouletteResponseSchema,
          404: ErrorSchemas.NotFound,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => userController.getRoulette(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().get(
    '/userGames',
    {
      preValidation: [app.authenticate],
      schema: {
        querystring: UserSchema.QueryStringSchema,
        response: {
          200: UserSchema.GetAllUserGamesResponseSchema,
          404: ErrorSchemas.NotFound,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => userController.getAllUserGames(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().patch(
    '/',
    {
      preValidation: [app.authenticate],
      schema: {
        body: UserSchema.UpdateUserBodySchema,
        response: {
          200: UserSchema.UpdateUserResponseSchema,
          404: ErrorSchemas.NotFound,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => userController.updateUser(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().delete(
    '',
    {
      preValidation: [app.authenticate, requireRecentAuth],
      schema: {
        response: {
          200: UserSchema.DeleteUserResponseSchema,
          404: ErrorSchemas.NotFound,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => userController.deleteUser(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().get(
    '/playedCount/:igdbId',
    {
      preValidation: [app.authenticate],
      schema: {
        params: UserSchema.UserGameParamsSchema,
        response: {
          200: UserSchema.GetUserGameStatsResponse,
          404: ErrorSchemas.NotFound,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => userController.getUserGameStats(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().patch(
    '/playedCount/:igdbId',
    {
      preValidation: [app.authenticate],
      schema: {
        body: UserSchema.UserGamePlayedCountUpdateBodySchema,
        params: UserSchema.UserGameParamsSchema,
        response: {
          200: UserSchema.GetUserGameStatsResponse,
          404: ErrorSchemas.NotFound,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) =>
      userController.updateUserGamePlayedCount(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().get(
    '/hoursPlayed/:igdbId',
    {
      preValidation: [app.authenticate],
      schema: {
        params: UserSchema.UserGameParamsSchema,
        response: {
          200: UserSchema.GetUserGameHoursResponse,
          404: ErrorSchemas.NotFound,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => userController.getUserGameHours(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().patch(
    '/hoursPlayed/:igdbId',
    {
      preValidation: [app.authenticate],
      schema: {
        body: UserSchema.UserGameHoursUpdateBodySchema,
        params: UserSchema.UserGameParamsSchema,
        response: {
          200: UserSchema.GetUserGameHoursResponse,
          400: ErrorSchemas.BadRequest,
          404: ErrorSchemas.NotFound,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => userController.updateUserGameHours(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().get(
    '/completedAt/:igdbId',
    {
      preValidation: [app.authenticate],
      schema: {
        params: UserSchema.UserGameParamsSchema,
        response: {
          200: UserSchema.GetUserGameCompletedAtResponse,
          404: ErrorSchemas.NotFound,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) =>
      userController.getUserGameCompletedAt(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().patch(
    '/completedAt/:igdbId',
    {
      preValidation: [app.authenticate],
      schema: {
        body: UserSchema.UserGameCompletedAtUpdateBodySchema,
        params: UserSchema.UserGameParamsSchema,
        response: {
          200: UserSchema.GetUserGameCompletedAtResponse,
          400: ErrorSchemas.BadRequest,
          404: ErrorSchemas.NotFound,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) =>
      userController.updateUserGameCompletedAt(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().get(
    '/featuredGames',
    {
      preValidation: [app.authenticate],
      schema: {
        response: {
          200: UserSchema.GetGamesToDisplayResponseSchema,
          404: ErrorSchemas.NotFound,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => userController.getGamesToDisplay(request, reply)
  )
}
