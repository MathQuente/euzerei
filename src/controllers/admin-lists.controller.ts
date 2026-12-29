import type { z } from 'zod'
import { FastifyReply, FastifyRequest } from 'fastify'
import {
  AdminReviewDeleteQuerySchema,
  AdminReviewParamsSchema,
  AdminReviewsListQuerySchema
} from '../schemas/admin-reviews.schema'
import { AdminListActionsService } from '../services/admin-list-actions.service'
import { AdminListsService } from '../services/admin-lists.service'
import type { ReviewActionActor } from '../services/admin-review-actions.service'

export class AdminListsController {
  constructor(
    private service: AdminListsService,
    private actions: AdminListActionsService
  ) {}

  private actor(request: FastifyRequest): ReviewActionActor {
    return {
      actorId: (request.user as { userId: string }).userId,
      ip: request.ip
    }
  }

  private id(request: FastifyRequest) {
    return (request.params as z.output<typeof AdminReviewParamsSchema>).id
  }

  async list(request: FastifyRequest, reply: FastifyReply) {
    const query = request.query as z.output<typeof AdminReviewsListQuerySchema>
    return reply.send(await this.service.list(query))
  }

  async summary(_request: FastifyRequest, reply: FastifyReply) {
    return reply.send(await this.service.summary())
  }

  async detail(request: FastifyRequest, reply: FastifyReply) {
    return reply.send(await this.service.detail(this.id(request)))
  }

  async hide(request: FastifyRequest, reply: FastifyReply) {
    return reply.send(
      await this.actions.hide(this.id(request), this.actor(request))
    )
  }

  async restore(request: FastifyRequest, reply: FastifyReply) {
    return reply.send(
      await this.actions.restore(this.id(request), this.actor(request))
    )
  }

  async dismiss(request: FastifyRequest, reply: FastifyReply) {
    return reply.send(
      await this.actions.dismiss(this.id(request), this.actor(request))
    )
  }

  async remove(request: FastifyRequest, reply: FastifyReply) {
    const { handle } = request.query as z.output<
      typeof AdminReviewDeleteQuerySchema
    >
    return reply.send(
      await this.actions.removeList(
        this.id(request),
        handle,
        this.actor(request)
      )
    )
  }
}
