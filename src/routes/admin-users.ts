import { FastifyInstance } from 'fastify'
import { ZodTypeProvider } from 'fastify-type-provider-zod'
import { AdminUsersController } from '../controllers/admin-users.controller'
import { importQueues, importQueuesRedis } from '../queues/import-queues'
import { ImportQueueRepository } from '../repositories/import-queue.repository'
import { AuthRepository } from '../repositories/auth.repository'
import { CacheRepository } from '../repositories/cache.repository'
import { AuthService } from '../services/auth.service'
import { AdminUserEmailsService } from '../services/admin-user-emails.service'
import { AdminUserActionsService } from '../services/admin-user-actions.service'
import { AdminUsersService } from '../services/admin-users.service'
import {
  AdminUsersListQuerySchema,
  AdminUserParamsSchema,
  AdminUserDeleteQuerySchema
} from '../schemas/admin-users.schema'

export async function adminUsersRoutes(app: FastifyInstance) {
  const controller = new AdminUsersController(
    new AdminUsersService(),
    new AdminUserActionsService(
      undefined,
      undefined,
      undefined,
      new ImportQueueRepository(importQueues, importQueuesRedis)
    ),
    new AdminUserEmailsService(
      new AuthService(new AuthRepository(), app.jwt, new CacheRepository())
    )
  )
  const typed = app.withTypeProvider<ZodTypeProvider>()

  typed.get(
    '/',
    { schema: { querystring: AdminUsersListQuerySchema } },
    async (request, reply) => controller.list(request, reply)
  )
  typed.get('/summary', async (request, reply) =>
    controller.summary(request, reply)
  )
  typed.get(
    '/:id',
    { schema: { params: AdminUserParamsSchema } },
    async (request, reply) => controller.detail(request, reply)
  )
  typed.post(
    '/:id/suspend',
    { schema: { params: AdminUserParamsSchema } },
    async (request, reply) => controller.suspend(request, reply)
  )
  typed.post(
    '/:id/reactivate',
    { schema: { params: AdminUserParamsSchema } },
    async (request, reply) => controller.reactivate(request, reply)
  )
  typed.post(
    '/:id/resend-verification',
    { schema: { params: AdminUserParamsSchema } },
    async (request, reply) => controller.resendVerification(request, reply)
  )
  typed.post(
    '/:id/password-reset',
    { schema: { params: AdminUserParamsSchema } },
    async (request, reply) => controller.resetPassword(request, reply)
  )
  typed.delete(
    '/:id',
    {
      schema: {
        params: AdminUserParamsSchema,
        querystring: AdminUserDeleteQuerySchema
      }
    },
    async (request, reply) => controller.deleteAccount(request, reply)
  )
}
