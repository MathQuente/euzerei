import type { FastifyError, FastifyInstance, FastifyReply } from 'fastify'
import { ClientError } from './errors/client-error'
import { z, ZodError } from 'zod'
import { IGDBRequestError } from './errors/igdb-request-error'
import { sendProblem } from './utils/problem'
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod'

type FastifyErrorHandler = FastifyInstance['errorHandler']

const CLIENT_ERROR_MESSAGES: Record<number, string> = {
  400: 'Bad request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not found',
  405: 'Method not allowed',
  413: 'Payload too large',
  415: 'Unsupported media type',
  429: 'Too many requests'
}

function sendInvalidInput(reply: FastifyReply, error: object) {
  return sendProblem(reply, 400, { message: 'Invalid input', error })
}

export const errorHandler: FastifyErrorHandler = (error, request, reply) => {
  if (error instanceof ZodError) {
    const { fieldErrors, formErrors } = z.flattenError(error)
    return sendInvalidInput(
      reply,
      formErrors.length > 0
        ? { ...fieldErrors, _form: formErrors }
        : fieldErrors
    )
  }

  if (hasZodFastifySchemaValidationErrors(error)) {
    const fields: Record<string, string[]> = {}
    for (const issue of error.validation) {
      const field = issue.instancePath.split('/')[1] || '_form'
      ;(fields[field] ??= []).push(issue.message ?? 'Invalid input')
    }
    return sendInvalidInput(reply, fields)
  }

  if (error instanceof ClientError) {
    return sendProblem(reply, error.statusCode, { message: error.message })
  }

  if (error instanceof IGDBRequestError) {
    return sendProblem(reply, 502, {
      message: 'Upstream game data provider failed'
    })
  }

  const fastifyError = error as FastifyError
  if (
    typeof fastifyError.statusCode === 'number' &&
    fastifyError.statusCode < 500
  ) {
    console.warn('[RequestError]', {
      method: request.method,
      url: request.url.split('?')[0],
      statusCode: fastifyError.statusCode,
      message: fastifyError.message
    })
    return sendProblem(reply, fastifyError.statusCode, {
      message: fastifyError.validation
        ? 'Invalid input'
        : (CLIENT_ERROR_MESSAGES[fastifyError.statusCode] ?? 'Bad request')
    })
  }

  console.error('[UnhandledError]', error)
  return sendProblem(reply, 500, { message: 'Internal server error' })
}
