import { FastifyInstance } from 'fastify'
import { ZodTypeProvider } from 'fastify-type-provider-zod'
import { ListController } from '../controllers/list.controller'
import { GameCacheRepository } from '../repositories/game-cache.repository'
import { ListRepository } from '../repositories/list.repository'
import { UserRepository } from '../repositories/users.repository'
import { ErrorSchemas } from '../schemas/error.schema'
import * as ListSchema from '../schemas/list.schema'
import * as ReviewSchema from '../schemas/review.schema'
import { GameCacheService } from '../services/game-cache.service'
import { ListService } from '../services/list.service'
import { userRateLimit } from '../utils/user-rate-limit'

const errors = {
  400: ErrorSchemas.BadRequest,
  404: ErrorSchemas.NotFound,
  409: ErrorSchemas.BadRequest,
  500: ErrorSchemas.InternalServerError
}

const socialErrors = { ...errors, 403: ErrorSchemas.BadRequest }

const writeLimit = { rateLimit: userRateLimit('lists-write', 60) }

export async function listRoutes(app: FastifyInstance) {
  const controller = new ListController(
    new ListService(
      new ListRepository(),
      new UserRepository(),
      new GameCacheService(new GameCacheRepository())
    )
  )
  const routes = app.withTypeProvider<ZodTypeProvider>()

  routes.post(
    '/lists',
    {
      preValidation: [app.authenticate],
      config: writeLimit,
      schema: {
        body: ListSchema.CreateListBodySchema,
        response: { 201: ListSchema.CreateListResponseSchema, ...errors }
      }
    },
    (request, reply) => controller.create(request, reply)
  )

  routes.get(
    '/lists/mine',
    {
      preValidation: [app.authenticate],
      schema: {
        querystring: ListSchema.MyListsQuerySchema,
        response: { 200: ListSchema.ListsResponseSchema, ...errors }
      }
    },
    (request, reply) => controller.getMyLists(request, reply)
  )

  routes.get(
    '/users/:userId/lists',
    {
      schema: {
        params: ListSchema.UserListsParamsSchema,
        querystring: ListSchema.PageQuerySchema,
        response: { 200: ListSchema.ListsResponseSchema, ...errors }
      }
    },
    (request, reply) => controller.getUserLists(request, reply)
  )

  routes.get(
    '/lists/:listId',
    {
      preValidation: [app.tryAuthenticate],
      schema: {
        params: ListSchema.ListParamsSchema,
        response: { 200: ListSchema.ListResponseSchema, ...errors }
      }
    },
    (request, reply) => controller.getList(request, reply)
  )

  routes.put(
    '/lists/:listId',
    {
      preValidation: [app.authenticate],
      config: writeLimit,
      schema: {
        params: ListSchema.ListParamsSchema,
        body: ListSchema.SaveListBodySchema,
        response: { 200: ListSchema.ListResponseSchema, ...errors }
      }
    },
    (request, reply) => controller.save(request, reply)
  )

  routes.delete(
    '/lists/:listId',
    {
      preValidation: [app.authenticate],
      config: writeLimit,
      schema: {
        params: ListSchema.ListParamsSchema,
        response: { 204: ListSchema.EmptyResponseSchema, ...errors }
      }
    },
    (request, reply) => controller.delete(request, reply)
  )

  const likeRoute = {
    preValidation: [app.authenticate],
    config: { rateLimit: userRateLimit('lists-like', 60) },
    schema: {
      params: ListSchema.ListParamsSchema,
      response: { 204: ListSchema.EmptyResponseSchema, ...socialErrors }
    }
  }

  routes.put('/lists/:listId/like', likeRoute, (request, reply) =>
    controller.like(request, reply)
  )

  routes.delete('/lists/:listId/like', likeRoute, (request, reply) =>
    controller.unlike(request, reply)
  )

  routes.post(
    '/lists/:listId/clone',
    {
      preValidation: [app.authenticate],
      config: writeLimit,
      schema: {
        params: ListSchema.ListParamsSchema,
        response: { 201: ListSchema.CreateListResponseSchema, ...socialErrors }
      }
    },
    (request, reply) => controller.clone(request, reply)
  )

  routes.post(
    '/lists/:listId/reports',
    {
      preValidation: [app.authenticate],
      config: { rateLimit: userRateLimit('list-report', 10, '1 hour') },
      schema: {
        params: ListSchema.ListParamsSchema,
        body: ReviewSchema.ReportReviewBodySchema,
        response: {
          201: ReviewSchema.ReportReviewResponseSchema,
          ...socialErrors
        }
      }
    },
    (request, reply) => controller.report(request, reply)
  )

  routes.post(
    '/lists/:listId/items',
    {
      preValidation: [app.authenticate],
      config: writeLimit,
      schema: {
        params: ListSchema.ListParamsSchema,
        body: ListSchema.AddListItemBodySchema,
        response: { 204: ListSchema.EmptyResponseSchema, ...errors }
      }
    },
    (request, reply) => controller.addItem(request, reply)
  )

  routes.delete(
    '/lists/:listId/items/:igdbId',
    {
      preValidation: [app.authenticate],
      config: writeLimit,
      schema: {
        params: ListSchema.ListItemParamsSchema,
        response: { 204: ListSchema.EmptyResponseSchema, ...errors }
      }
    },
    (request, reply) => controller.removeItem(request, reply)
  )
}
