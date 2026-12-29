import { FastifyInstance } from 'fastify'
import { ZodTypeProvider } from 'fastify-type-provider-zod'
import { AdminListsController } from '../controllers/admin-lists.controller'
import { AdminListActionsService } from '../services/admin-list-actions.service'
import { AdminListsService } from '../services/admin-lists.service'
import {
  AdminReviewsListQuerySchema,
  AdminReviewParamsSchema,
  AdminReviewDeleteQuerySchema
} from '../schemas/admin-reviews.schema'

export async function adminListsRoutes(app: FastifyInstance) {
  const controller = new AdminListsController(
    new AdminListsService(),
    new AdminListActionsService()
  )
  const typed = app.withTypeProvider<ZodTypeProvider>()

  typed.get(
    '/',
    { schema: { querystring: AdminReviewsListQuerySchema } },
    async (request, reply) => controller.list(request, reply)
  )
  typed.get('/summary', async (request, reply) =>
    controller.summary(request, reply)
  )
  typed.get(
    '/:id',
    { schema: { params: AdminReviewParamsSchema } },
    async (request, reply) => controller.detail(request, reply)
  )
  typed.post(
    '/:id/hide',
    { schema: { params: AdminReviewParamsSchema } },
    async (request, reply) => controller.hide(request, reply)
  )
  typed.post(
    '/:id/restore',
    { schema: { params: AdminReviewParamsSchema } },
    async (request, reply) => controller.restore(request, reply)
  )
  typed.post(
    '/:id/dismiss',
    { schema: { params: AdminReviewParamsSchema } },
    async (request, reply) => controller.dismiss(request, reply)
  )
  typed.delete(
    '/:id',
    {
      schema: {
        params: AdminReviewParamsSchema,
        querystring: AdminReviewDeleteQuerySchema
      }
    },
    async (request, reply) => controller.remove(request, reply)
  )
}
