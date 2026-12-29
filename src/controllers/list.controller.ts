import type { z } from 'zod'
import { FastifyReply, FastifyRequest } from 'fastify'
import { ListService } from '../services/list.service'
import * as ListSchema from '../schemas/list.schema'
import type { ReportReviewBodySchema } from '../schemas/review.schema'

export class ListController {
  constructor(private listService: ListService) {}

  async create(request: FastifyRequest, reply: FastifyReply) {
    const data = request.body as z.output<
      typeof ListSchema.CreateListBodySchema
    >
    const list = await this.listService.create(request.user.userId, data)
    return reply.status(201).send(list)
  }

  async getList(request: FastifyRequest, reply: FastifyReply) {
    const { listId } = request.params as z.output<
      typeof ListSchema.ListParamsSchema
    >
    const viewerId = (request.user as { userId?: string } | null)?.userId
    const list = await this.listService.getList(listId, viewerId ?? null)
    return reply.status(200).send(list)
  }

  async getMyLists(request: FastifyRequest, reply: FastifyReply) {
    const query = request.query as z.output<
      typeof ListSchema.MyListsQuerySchema
    >
    const lists = await this.listService.getMyLists(request.user.userId, query)
    return reply.status(200).send(lists)
  }

  async getUserLists(request: FastifyRequest, reply: FastifyReply) {
    const { userId } = request.params as z.output<
      typeof ListSchema.UserListsParamsSchema
    >
    const query = request.query as z.output<typeof ListSchema.PageQuerySchema>
    const lists = await this.listService.getUserLists(userId, query)
    return reply.status(200).send(lists)
  }

  async save(request: FastifyRequest, reply: FastifyReply) {
    const { listId } = request.params as z.output<
      typeof ListSchema.ListParamsSchema
    >
    const { version, items, ...data } = request.body as z.output<
      typeof ListSchema.SaveListBodySchema
    >
    const list = await this.listService.save(
      listId,
      request.user.userId,
      version,
      data,
      items
    )
    return reply.status(200).send(list)
  }

  async addItem(request: FastifyRequest, reply: FastifyReply) {
    const { listId } = request.params as z.output<
      typeof ListSchema.ListParamsSchema
    >
    const { igdbId } = request.body as z.output<
      typeof ListSchema.AddListItemBodySchema
    >
    await this.listService.addItem(listId, request.user.userId, igdbId)
    return reply.status(204).send()
  }

  async removeItem(request: FastifyRequest, reply: FastifyReply) {
    const { listId, igdbId } = request.params as z.output<
      typeof ListSchema.ListItemParamsSchema
    >
    await this.listService.removeItem(listId, request.user.userId, igdbId)
    return reply.status(204).send()
  }

  async like(request: FastifyRequest, reply: FastifyReply) {
    const { listId } = request.params as z.output<
      typeof ListSchema.ListParamsSchema
    >
    await this.listService.like(listId, request.user.userId)
    return reply.status(204).send()
  }

  async unlike(request: FastifyRequest, reply: FastifyReply) {
    const { listId } = request.params as z.output<
      typeof ListSchema.ListParamsSchema
    >
    await this.listService.unlike(listId, request.user.userId)
    return reply.status(204).send()
  }

  async clone(request: FastifyRequest, reply: FastifyReply) {
    const { listId } = request.params as z.output<
      typeof ListSchema.ListParamsSchema
    >
    const list = await this.listService.clone(listId, request.user.userId)
    return reply.status(201).send(list)
  }

  async report(request: FastifyRequest, reply: FastifyReply) {
    const { listId } = request.params as z.output<
      typeof ListSchema.ListParamsSchema
    >
    const { reason } = request.body as z.output<typeof ReportReviewBodySchema>
    const result = await this.listService.report(
      listId,
      request.user.userId,
      reason
    )
    return reply.status(201).send(result)
  }

  async delete(request: FastifyRequest, reply: FastifyReply) {
    const { listId } = request.params as z.output<
      typeof ListSchema.ListParamsSchema
    >
    await this.listService.delete(listId, request.user.userId)
    return reply.status(204).send()
  }
}
