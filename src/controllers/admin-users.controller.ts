import type { z } from 'zod'
import { FastifyReply, FastifyRequest } from 'fastify'
import {
  AdminUserDeleteQuerySchema,
  AdminUserParamsSchema,
  AdminUsersListQuerySchema
} from '../schemas/admin-users.schema'
import { AdminUserEmailsService } from '../services/admin-user-emails.service'
import { AdminUserActionsService } from '../services/admin-user-actions.service'
import { AdminUsersService } from '../services/admin-users.service'

export class AdminUsersController {
  constructor(
    private adminUsersService: AdminUsersService,
    private actions: AdminUserActionsService,
    private emails: AdminUserEmailsService
  ) {}

  async list(request: FastifyRequest, reply: FastifyReply) {
    const query = request.query as z.output<typeof AdminUsersListQuerySchema>

    return reply.send(await this.adminUsersService.list(query))
  }

  async summary(_request: FastifyRequest, reply: FastifyReply) {
    return reply.send(await this.adminUsersService.summary())
  }

  async detail(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as z.output<typeof AdminUserParamsSchema>

    return reply.send(await this.adminUsersService.detail(id))
  }

  async suspend(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as z.output<typeof AdminUserParamsSchema>

    return reply.send(await this.actions.suspend(id, this.actor(request)))
  }

  async reactivate(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as z.output<typeof AdminUserParamsSchema>

    return reply.send(await this.actions.reactivate(id, this.actor(request)))
  }

  async deleteAccount(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as z.output<typeof AdminUserParamsSchema>
    const { handle } = request.query as z.output<
      typeof AdminUserDeleteQuerySchema
    >

    return reply.send(
      await this.actions.deleteAccount(id, handle, this.actor(request))
    )
  }

  async resendVerification(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as z.output<typeof AdminUserParamsSchema>

    return reply.send(
      await this.emails.resendVerification(id, this.actor(request))
    )
  }

  async resetPassword(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as z.output<typeof AdminUserParamsSchema>

    return reply.send(await this.emails.resetPassword(id, this.actor(request)))
  }

  private actor(request: FastifyRequest) {
    return { actorId: request.user.userId, ip: request.ip }
  }
}
