import { FastifyInstance } from 'fastify'
import { ZodTypeProvider } from 'fastify-type-provider-zod'
import { AdminReviewsController } from '../controllers/admin-reviews.controller'
import { AdminReviewActionsService } from '../services/admin-review-actions.service'
import { AdminReviewsService } from '../services/admin-reviews.service'
import {
  AdminReviewsListQuerySchema,
  AdminReviewParamsSchema,
  AdminReviewDeleteQuerySchema
} from '../schemas/admin-reviews.schema'

export async function adminReviewsRoutes(app: FastifyInstance) {
  const controller = new AdminReviewsController(
    new AdminReviewsService(),
    new AdminReviewActionsService()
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
