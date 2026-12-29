import type { FastifyInstance, FastifySchemaCompiler } from 'fastify'
import {
  serializerCompiler,
  validatorCompiler
} from 'fastify-type-provider-zod'
import type { z } from 'zod'

export const requestValidatorCompiler: FastifySchemaCompiler<
  z.ZodType
> = route => {
  const validate = validatorCompiler(route)
  return data =>
    validate(route.httpPart === 'body' && data === null ? undefined : data)
}

export function setupZodTypeProvider(app: FastifyInstance) {
  app.setValidatorCompiler(requestValidatorCompiler)
  app.setSerializerCompiler(serializerCompiler)
}
