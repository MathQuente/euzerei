import type { z } from 'zod'
import { FastifyReply, FastifyRequest } from 'fastify'
import { WrappedService } from '../services/wrapped.service'
import * as WrappedSchema from '../schemas/wrapped.schema'

export class WrappedController {
  constructor(private wrappedService: WrappedService) {}

  async get(request: FastifyRequest, reply: FastifyReply) {
    const { year } = request.params as z.output<
      typeof WrappedSchema.WrappedParamsSchema
    >
    const result = await this.wrappedService.get(request.user.userId, year)

    return reply
      .header('Cache-Control', 'private, no-store')
      .status(200)
      .send(result)
  }
}
