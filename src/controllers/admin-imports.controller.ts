import type { z } from 'zod'
import { FastifyReply, FastifyRequest } from 'fastify'
import { ImportListQuerySchema } from '../schemas/admin-imports.schema'
import {
  FailedJobParamsSchema,
  FailedJobsQuerySchema,
  QueueStoreParamsSchema
} from '../schemas/admin-queues.schema'
import { AdminImportsService } from '../services/admin-imports.service'

export class AdminImportsController {
  constructor(private adminImportsService: AdminImportsService) {}

  async list(request: FastifyRequest, reply: FastifyReply) {
    const query = request.query as z.output<typeof ImportListQuerySchema>

    return reply.send(await this.adminImportsService.list(query))
  }

  async summary(_request: FastifyRequest, reply: FastifyReply) {
    return reply.send(await this.adminImportsService.summary())
  }

  async failures(_request: FastifyRequest, reply: FastifyReply) {
    return reply.send(await this.adminImportsService.failures())
  }

  async pauseQueue(request: FastifyRequest, reply: FastifyReply) {
    return this.setQueuePaused(request, reply, true)
  }

  async resumeQueue(request: FastifyRequest, reply: FastifyReply) {
    return this.setQueuePaused(request, reply, false)
  }

  private async setQueuePaused(
    request: FastifyRequest,
    reply: FastifyReply,
    paused: boolean
  ) {
    const { store } = request.params as z.output<typeof QueueStoreParamsSchema>

    return reply.send(
      await this.adminImportsService.setQueuePaused(store, paused, {
        actorId: request.user.userId,
        ip: request.ip
      })
    )
  }

  async retryJob(request: FastifyRequest, reply: FastifyReply) {
    const { store, id } = request.params as z.output<
      typeof FailedJobParamsSchema
    >

    return reply.send(
      await this.adminImportsService.retryFailedJob(store, id, {
        actorId: request.user.userId,
        ip: request.ip
      })
    )
  }

  async discardJob(request: FastifyRequest, reply: FastifyReply) {
    const { store, id } = request.params as z.output<
      typeof FailedJobParamsSchema
    >

    return reply.send(
      await this.adminImportsService.discardFailedJob(store, id, {
        actorId: request.user.userId,
        ip: request.ip
      })
    )
  }

  async queues(_request: FastifyRequest, reply: FastifyReply) {
    return reply.send(await this.adminImportsService.queues())
  }

  async failedJobs(request: FastifyRequest, reply: FastifyReply) {
    const { store } = request.query as z.output<typeof FailedJobsQuerySchema>

    return reply.send(await this.adminImportsService.failedJobs(store))
  }
}
