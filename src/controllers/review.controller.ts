import type { z } from 'zod'
import { FastifyReply, FastifyRequest } from 'fastify'
import { ReviewService } from '../services/review.service'
import * as ReviewSchema from '../schemas/review.schema'

export class ReviewController {
  constructor(private reviewService: ReviewService) {}

  async upsertReview(request: FastifyRequest, reply: FastifyReply) {
    const { igdbId } = request.params as z.output<
      typeof ReviewSchema.ReviewParamsSchema
    >
    const { text } = request.body as z.output<
      typeof ReviewSchema.ReviewBodySchema
    >
    const userId = request.user.userId

    const { review } = await this.reviewService.upsertReview(
      igdbId,
      userId,
      text
    )

    return reply.status(200).send({ review })
  }

  async getOwnReview(request: FastifyRequest, reply: FastifyReply) {
    const { igdbId } = request.params as z.output<
      typeof ReviewSchema.ReviewParamsSchema
    >
    const userId = request.user.userId

    const { review } = await this.reviewService.findOwnReview(igdbId, userId)

    return reply.status(200).send({ review })
  }

  async deleteReview(request: FastifyRequest, reply: FastifyReply) {
    const { igdbId } = request.params as z.output<
      typeof ReviewSchema.ReviewParamsSchema
    >
    const userId = request.user.userId

    await this.reviewService.deleteReview(igdbId, userId)

    return reply.status(204).send()
  }

  async reportReview(request: FastifyRequest, reply: FastifyReply) {
    const { igdbId, authorId } = request.params as z.output<
      typeof ReviewSchema.ReportReviewParamsSchema
    >
    const { reason } = request.body as z.output<
      typeof ReviewSchema.ReportReviewBodySchema
    >

    const result = await this.reviewService.reportReview(
      igdbId,
      authorId,
      request.user.userId,
      reason
    )

    return reply.status(201).send(result)
  }

  async getCommunityReviews(request: FastifyRequest, reply: FastifyReply) {
    const { igdbId } = request.params as z.output<
      typeof ReviewSchema.ReviewParamsSchema
    >
    const { pageIndex, limit } = request.query as z.output<
      typeof ReviewSchema.CommunityReviewsQueryStringSchema
    >

    const viewerId =
      (request.user as { userId?: string } | undefined)?.userId ?? null

    const { reviews, total } = await this.reviewService.findCommunityReviews(
      igdbId,
      pageIndex,
      limit,
      viewerId
    )

    return reply.header('Vary', 'Cookie').status(200).send({ reviews, total })
  }
}
