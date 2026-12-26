import { FastifyInstance } from 'fastify'
import { ZodTypeProvider } from 'fastify-type-provider-zod'
import { WrappedController } from '../controllers/wrapped.controller'
import { WrappedService } from '../services/wrapped.service'
import * as WrappedSchema from '../schemas/wrapped.schema'
import { ErrorSchemas } from '../schemas/error.schema'

export async function wrappedRoutes(app: FastifyInstance) {
  const controller = new WrappedController(new WrappedService())

  app.withTypeProvider<ZodTypeProvider>().get(
    '/:year',
    {
      preValidation: [app.authenticate],
      schema: {
        params: WrappedSchema.WrappedParamsSchema,
        response: {
          200: WrappedSchema.WrappedResponseSchema,
          404: ErrorSchemas.NotFound,
          500: ErrorSchemas.InternalServerError
        }
      }
    },
    async (request, reply) => controller.get(request, reply)
  )
}
