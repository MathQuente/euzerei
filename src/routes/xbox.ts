import { FastifyInstance } from 'fastify'
import { ZodTypeProvider } from 'fastify-type-provider-zod'
import { XboxService } from '../services/xbox.service'
import { XboxController } from '../controllers/xbox.controller'
import { UserRepository } from '../repositories/users.repository'
import { GameCacheRepository } from '../repositories/game-cache.repository'
import { GameCacheService } from '../services/game-cache.service'
import { XboxApiService } from '../services/xbox-api.service'
import * as XboxSchema from '../schemas/xbox.schema'
import { ErrorSchemas } from '../schemas/error.schema'

export async function xboxRoutes(app: FastifyInstance) {
  const userRepository = new UserRepository()
  const gameCacheRepository = new GameCacheRepository()
  const gameCacheService = new GameCacheService(gameCacheRepository)
  const xboxService = new XboxService(
    userRepository,
    gameCacheService,
    new XboxApiService()
  )
  const xboxController = new XboxController(xboxService)

  app.withTypeProvider<ZodTypeProvider>().post(
    '/oauth',
    {
      preValidation: [app.authenticate],
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: {
        response: {
          200: XboxSchema.StartXboxLinkResponseSchema,
          500: ErrorSchemas.InternalServerError,
          503: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => xboxController.startLink(request, reply)
  )

  app.get(
    '/oauth/callback',
    {
      schema: { querystring: XboxSchema.XboxCallbackQuerySchema },
      preValidation: [app.authenticate],
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } }
    },
    async (request, reply) => xboxController.linkCallback(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().patch(
    '/:accountId',
    {
      preValidation: [app.authenticate],
      schema: {
        params: XboxSchema.DisconnectParamsSchema,
        body: XboxSchema.SetPreferredConsoleBodySchema,
        response: {
          200: XboxSchema.SetPreferredConsoleResponseSchema,
          400: ErrorSchemas.BadRequest,
          404: ErrorSchemas.NotFound,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => xboxController.setPreferredConsole(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().delete(
    '/:accountId',
    {
      preValidation: [app.authenticate],
      schema: {
        params: XboxSchema.DisconnectParamsSchema,
        response: {
          204: XboxSchema.DisconnectResponseSchema,
          404: ErrorSchemas.NotFound,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => xboxController.disconnect(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().post(
    '/import',
    {
      preValidation: [app.authenticate],
      schema: {
        response: {
          202: XboxSchema.StartImportResponseSchema,
          400: ErrorSchemas.BadRequest,
          404: ErrorSchemas.NotFound,
          409: ErrorSchemas.BadRequest,
          429: ErrorSchemas.BadRequest,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => xboxController.startImport(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().get(
    '/import',
    {
      preValidation: [app.authenticate],
      schema: {
        response: {
          200: XboxSchema.ImportStatusResponseSchema,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => xboxController.getImportStatus(request, reply)
  )
}
