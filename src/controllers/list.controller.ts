import { FastifyReply, FastifyRequest } from 'fastify'
import { ListService } from '../services/list.service'
import * as ListSchema from '../schemas/list.schema'

export class ListController {
  constructor(private listService: ListService) {}

  async create(request: FastifyRequest, reply: FastifyReply) {
    const data = request.body as Parameters<ListService['create']>[1]
    const list = await this.listService.create(request.user.userId, data)
    return reply.status(201).send(list)
  }

  async getList(request: FastifyRequest, reply: FastifyReply) {
    const { listId } = ListSchema.ListParamsSchema.parse(request.params)
    const viewerId = (request.user as { userId?: string } | null)?.userId
    const list = await this.listService.getList(listId, viewerId ?? null)
    return reply.status(200).send(list)
  }

  async getMyLists(request: FastifyRequest, reply: FastifyReply) {
    const query = ListSchema.MyListsQuerySchema.parse(request.query)
    const lists = await this.listService.getMyLists(request.user.userId, query)
    return reply.status(200).send(lists)
  }

  async getUserLists(request: FastifyRequest, reply: FastifyReply) {
    const { userId } = ListSchema.UserListsParamsSchema.parse(request.params)
    const query = ListSchema.PageQuerySchema.parse(request.query)
    const lists = await this.listService.getUserLists(userId, query)
    return reply.status(200).send(lists)
  }

  async save(request: FastifyRequest, reply: FastifyReply) {
    const { listId } = ListSchema.ListParamsSchema.parse(request.params)
    const { version, items, ...data } = request.body as ReturnType<
      typeof ListSchema.SaveListBodySchema.parse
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
    const { listId } = ListSchema.ListParamsSchema.parse(request.params)
    const { igdbId } = ListSchema.AddListItemBodySchema.parse(request.body)
    await this.listService.addItem(listId, request.user.userId, igdbId)
    return reply.status(204).send()
  }

  async removeItem(request: FastifyRequest, reply: FastifyReply) {
    const { listId, igdbId } = ListSchema.ListItemParamsSchema.parse(
      request.params
    )
    await this.listService.removeItem(listId, request.user.userId, igdbId)
    return reply.status(204).send()
  }

  async delete(request: FastifyRequest, reply: FastifyReply) {
    const { listId } = ListSchema.ListParamsSchema.parse(request.params)
    await this.listService.delete(listId, request.user.userId)
    return reply.status(204).send()
  }
}
