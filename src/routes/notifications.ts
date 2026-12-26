import { FastifyInstance } from 'fastify'
import { ZodTypeProvider } from 'fastify-type-provider-zod'
import { NotificationController } from '../controllers/notification.controller'
import { NotificationService } from '../services/notification.service'
import * as NotificationSchema from '../schemas/notification.schema'
import { ErrorSchemas } from '../schemas/error.schema'

export async function notificationRoutes(app: FastifyInstance) {
  const controller = new NotificationController(new NotificationService())

  app.withTypeProvider<ZodTypeProvider>().get(
    '/',
    {
      preValidation: [app.authenticate],
      schema: {
        querystring: NotificationSchema.NotificationListQuerySchema,
        response: {
          200: NotificationSchema.NotificationListResponseSchema,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => controller.list(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().get(
    '/unread-count',
    {
      preValidation: [app.authenticate],
      schema: {
        response: {
          200: NotificationSchema.UnreadCountResponseSchema,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => controller.unreadCount(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().post(
    '/read',
    {
      preValidation: [app.authenticate],
      schema: {
        body: NotificationSchema.MarkReadBodySchema,
        response: {
          204: NotificationSchema.MarkReadResponseSchema,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => controller.markRead(request, reply)
  )
}
