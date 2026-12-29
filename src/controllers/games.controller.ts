import type { z } from 'zod'
import { FastifyReply, FastifyRequest } from 'fastify'
import * as GameSchema from '../schemas/game.schema'
import { GameService } from '../services/games.service'

export class GameController {
  constructor(private gameService: GameService) {}

  async getGame(request: FastifyRequest, reply: FastifyReply) {
    const { igdbId } = request.params as z.output<
      typeof GameSchema.GameParamsSchema
    >

    const { game, relatedGames } = await this.gameService.findGameById(igdbId)

    return reply.status(200).send({ game, relatedGames })
  }

  async getGameBySlug(request: FastifyRequest, reply: FastifyReply) {
    const { slug } = request.params as z.output<
      typeof GameSchema.GameSlugParamsSchema
    >

    const { game, relatedGames } = await this.gameService.findGameBySlug(slug)

    return reply.status(200).send({ game, relatedGames })
  }

  async getAllGames(request: FastifyRequest, reply: FastifyReply) {
    const { query, limit, pageIndex, sortBy, sortOrder, platforms } =
      request.query as z.output<typeof GameSchema.GameQueryStringSchema>
    const userId = request.user?.userId

    const { games, total } = await this.gameService.findAllGames(
      query,
      limit,
      pageIndex,
      sortBy,
      sortOrder,
      userId,
      platforms
    )

    return reply.status(200).send({ games, total })
  }

  async getFeaturedGames(request: FastifyRequest, reply: FastifyReply) {
    const userId = request.user?.userId

    const { mostRatedGames, trendingGames, recentGames, futureGames } =
      await this.gameService.findFeaturedGames(userId)

    return reply.send({
      mostRatedGames,
      trendingGames,
      recentGames,
      futureGames
    })
  }

  async getSimilarGames(request: FastifyRequest, reply: FastifyReply) {
    const { igdbId } = request.params as z.output<
      typeof GameSchema.GameParamsSchema
    >
    const userId = request.user?.userId

    const similarGames = await this.gameService.findSimilarGames(igdbId, userId)

    return reply.send({ similarGames })
  }

  async getComingSoonGames(request: FastifyRequest, reply: FastifyReply) {
    const { limit, pageIndex } = request.query as z.output<
      typeof GameSchema.ComingSoonQueryStringSchema
    >
    const userId = request.user?.userId

    const { games, total } = await this.gameService.findComingSoonGames(
      limit,
      pageIndex,
      userId
    )

    return reply.send({ games, total })
  }
}
