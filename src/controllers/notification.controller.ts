import type { z } from 'zod'
import { FastifyReply, FastifyRequest } from 'fastify'
import { NotificationService } from '../services/notification.service'
import * as NotificationSchema from '../schemas/notification.schema'

export class NotificationController {
  constructor(private notificationService: NotificationService) {}

  async list(request: FastifyRequest, reply: FastifyReply) {
    const { cursor } = request.query as z.output<
      typeof NotificationSchema.NotificationListQuerySchema
    >
    const page = await this.notificationService.list(
      request.user.userId,
      cursor
    )

    return reply.status(200).send(page)
  }

  async unreadCount(request: FastifyRequest, reply: FastifyReply) {
    const result = await this.notificationService.unreadCount(
      request.user.userId
    )

    return reply.status(200).send(result)
  }

  async markRead(request: FastifyRequest, reply: FastifyReply) {
    const body = request.body as z.output<
      typeof NotificationSchema.MarkReadBodySchema
    >

    await this.notificationService.markRead(request.user.userId, body)

    return reply.status(204).send()
  }
}
