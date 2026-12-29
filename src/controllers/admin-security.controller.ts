import type { z } from 'zod'
import { FastifyReply, FastifyRequest } from 'fastify'
import {
  BlockParamsSchema,
  SessionParamsSchema
} from '../schemas/admin-security.schema'
import { AdminSecurityService } from '../services/admin-security.service'

export class AdminSecurityController {
  constructor(private adminSecurityService: AdminSecurityService) {}

  async summary(_request: FastifyRequest, reply: FastifyReply) {
    return reply.send(await this.adminSecurityService.summary())
  }

  async blocks(_request: FastifyRequest, reply: FastifyReply) {
    return reply.send(await this.adminSecurityService.blocks())
  }

  async logins(_request: FastifyRequest, reply: FastifyReply) {
    return reply.send(await this.adminSecurityService.logins())
  }

  async sessions(_request: FastifyRequest, reply: FastifyReply) {
    return reply.send(await this.adminSecurityService.sessions())
  }

  async releaseBlock(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as z.output<typeof BlockParamsSchema>

    return reply.send(
      await this.adminSecurityService.releaseBlock(id, {
        actorId: request.user.userId,
        ip: request.ip
      })
    )
  }

  async endSession(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as z.output<typeof SessionParamsSchema>

    return reply.send(
      await this.adminSecurityService.endSession(id, {
        actorId: request.user.userId,
        ip: request.ip
      })
    )
  }

  async protections(_request: FastifyRequest, reply: FastifyReply) {
    return reply.send(await this.adminSecurityService.protections())
  }
}
