import type { z } from 'zod'
import { FastifyReply, FastifyRequest } from 'fastify'
import { UserGamePlatformService } from '../services/user-game-platform.service'
import * as UserSchema from '../schemas/user.schema'

export class UserGamePlatformController {
  constructor(private userGamePlatformService: UserGamePlatformService) {}

  async getPlatforms(request: FastifyRequest, reply: FastifyReply) {
    const { igdbId } = request.params as z.output<
      typeof UserSchema.UserGameParamsSchema
    >
    const userId = request.user.userId

    const result = await this.userGamePlatformService.getPlatforms(
      userId,
      igdbId
    )

    return reply.status(200).send(result)
  }

  async addPlatform(request: FastifyRequest, reply: FastifyReply) {
    const {
      igdbId,
      platform,
      console: gameConsole
    } = request.params as z.output<
      typeof UserSchema.UserGamePlatformParamsSchema
    >
    const userId = request.user.userId

    const result = await this.userGamePlatformService.addPlatform(
      userId,
      igdbId,
      platform,
      gameConsole
    )

    return reply.status(200).send(result)
  }

  async updatePlatform(request: FastifyRequest, reply: FastifyReply) {
    const {
      igdbId,
      platform,
      console: gameConsole
    } = request.params as z.output<
      typeof UserSchema.UserGamePlatformParamsSchema
    >
    const patch = request.body as z.output<
      typeof UserSchema.UserGamePlatformUpdateBodySchema
    >
    const userId = request.user.userId

    const result = await this.userGamePlatformService.updatePlatform(
      userId,
      igdbId,
      platform,
      gameConsole,
      patch
    )

    return reply.status(200).send(result)
  }

  async removePlatform(request: FastifyRequest, reply: FastifyReply) {
    const {
      igdbId,
      platform,
      console: gameConsole
    } = request.params as z.output<
      typeof UserSchema.UserGamePlatformParamsSchema
    >
    const userId = request.user.userId

    const result = await this.userGamePlatformService.removePlatform(
      userId,
      igdbId,
      platform,
      gameConsole
    )

    return reply.status(200).send(result)
  }
}
