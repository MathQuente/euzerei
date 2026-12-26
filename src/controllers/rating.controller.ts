import type { z } from 'zod'
import { FastifyReply, FastifyRequest } from 'fastify'
import { RatingService } from '../services/rating.service'
import * as RatingSchema from '../schemas/rating.schema'

export class RatingController {
  constructor(private ratingService: RatingService) {}

  async createRatingToGame(request: FastifyRequest, reply: FastifyReply) {
    const { igdbId } = request.params as z.output<
      typeof RatingSchema.RatingParamsSchema
    >
    const { value } = request.body as z.output<
      typeof RatingSchema.RatingBodySchema
    >
    const userId = request.user.userId

    const { rating, promotedToPlayed, addedAsPlaying } =
      await this.ratingService.createRating(igdbId, value, userId)

    return reply.status(201).send({ rating, promotedToPlayed, addedAsPlaying })
  }

  async getUserGameRating(request: FastifyRequest, reply: FastifyReply) {
    const { igdbId } = request.params as z.output<
      typeof RatingSchema.RatingParamsSchema
    >
    const userId = request.user.userId

    const { rating } = await this.ratingService.findUniqueByUserGame(
      igdbId,
      userId
    )

    return reply.send({ rating })
  }

  async getAverageRatingOfGame(request: FastifyRequest, reply: FastifyReply) {
    const { igdbId } = request.params as z.output<
      typeof RatingSchema.RatingParamsSchema
    >

    return reply.send(await this.ratingService.findAverageRating(igdbId))
  }

  async deleteRating(request: FastifyRequest, reply: FastifyReply) {
    const { igdbId } = request.params as z.output<
      typeof RatingSchema.RatingParamsSchema
    >
    const userId = request.user.userId

    await this.ratingService.deleteRating(igdbId, userId)

    return reply.status(204).send()
  }

  async getAllRatings(request: FastifyRequest, reply: FastifyReply) {
    const { limit, pageIndex } = request.query as z.output<
      typeof RatingSchema.GetRatingsQueryStringSchema
    >

    const { ratings } = await this.ratingService.findManyRating(
      pageIndex,
      limit
    )

    return reply.send({ ratings })
  }

  async getRatingDistribution(request: FastifyRequest, reply: FastifyReply) {
    const { igdbId } = request.params as z.output<
      typeof RatingSchema.RatingParamsSchema
    >

    const { ratings } = await this.ratingService.findRatingDistribution(igdbId)

    return reply.send({ ratings })
  }

  async getCountByGame(request: FastifyRequest, reply: FastifyReply) {
    const { igdbId } = request.params as z.output<
      typeof RatingSchema.RatingParamsSchema
    >

    const { ratings } = await this.ratingService.countRatingsByGame(igdbId)

    return reply.send({ ratings })
  }
}
