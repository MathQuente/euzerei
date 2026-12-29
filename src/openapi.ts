import type { FastifyInstance, FastifySchema, RouteOptions } from 'fastify'
import fastifySwagger, { SwaggerTransform } from '@fastify/swagger'
import { z } from 'zod'

export const API_DOCS_PREFIX = '/docs'

const TAG_GROUPS = ['users', 'admin']
const TAG_SUBGROUPS = [
  'steam',
  'psn',
  'xbox',
  'suggestions',
  'audit',
  'catalog',
  'health',
  'imports',
  'lists',
  'overview',
  'queues',
  'reviews',
  'security',
  'settings',
  'users'
]

function tagFor(url: string) {
  const [, first, second] = url.split('/')
  if (first === 'health' || first === 'ready') return 'health'
  return TAG_GROUPS.includes(first) && TAG_SUBGROUPS.includes(second)
    ? `${first}/${second}`
    : first
}

function securityFor(
  app: FastifyInstance,
  url: string,
  route: RouteOptions
): Record<string, string[]>[] {
  const hooks: unknown[] = [route.onRequest, route.preValidation].flat()
  if (url.startsWith('/admin') || hooks.includes(app.authenticateAdmin)) {
    return [{ panelToken: [] }]
  }
  if (hooks.includes(app.authenticate)) return [{ session: [] }]
  if (hooks.includes(app.tryAuthenticate)) return [{}, { session: [] }]
  return []
}

type Direction = 'input' | 'output'

function toJsonSchema(schema: z.ZodType, io: Direction) {
  const jsonSchema = z.toJSONSchema(schema, {
    io,
    unrepresentable: 'any',
    override: ({ zodSchema, jsonSchema }) => {
      if (zodSchema._zod.def.type === 'date') {
        jsonSchema.type = 'string'
        jsonSchema.format = 'date-time'
      }
    }
  })
  delete jsonSchema.$schema
  if (io === 'input' && schema instanceof z.ZodObject && jsonSchema.required) {
    jsonSchema.required = jsonSchema.required.filter(
      name => !(schema.shape[name] as z.ZodType).safeParse(undefined).success
    )
  }
  return jsonSchema
}

function convertSchema(schema: FastifySchema = {}) {
  const converted: Record<string, unknown> = { ...schema }
  for (const part of ['params', 'querystring', 'body'] as const) {
    if (schema[part]) {
      converted[part] = toJsonSchema(schema[part] as z.ZodType, 'input')
    }
  }
  if (schema.response) {
    converted.response = Object.fromEntries(
      Object.entries(schema.response as Record<string, z.ZodType>).map(
        ([status, response]) => [status, toJsonSchema(response, 'output')]
      )
    )
  }
  return converted
}

export async function registerOpenApi(app: FastifyInstance) {
  const transform: SwaggerTransform = ({ schema, url, route }) => {
    const documented: FastifySchema & Record<string, unknown> = {
      ...convertSchema(schema),
      tags: [tagFor(url)],
      security: securityFor(app, url, route)
    }
    if (url === '/users/playedCount/:igdbId' && route.method === 'PATCH') {
      documented.headers = {
        type: 'object',
        properties: { 'idempotency-key': { type: 'string' } }
      }
    }
    return { schema: documented, url }
  }

  await app.register(fastifySwagger, {
    openapi: {
      openapi: '3.1.0',
      info: { title: 'Lib API', version: '1.0.0' },
      servers: [{ url: 'http://localhost:3333' }],
      components: {
        securitySchemes: {
          session: { type: 'apiKey', in: 'cookie', name: 'accessToken' },
          panelToken: { type: 'http', scheme: 'bearer' }
        }
      }
    },
    transform
  })
}

export async function registerApiDocsPage(app: FastifyInstance) {
  const { default: fastifySwaggerUi } = await import('@fastify/swagger-ui')
  await app.register(fastifySwaggerUi, {
    routePrefix: API_DOCS_PREFIX,
    staticCSP: true,
    transformSpecification: document => ({
      ...document,
      servers: [{ url: '/' }]
    }),
    transformSpecificationClone: true
  })
}
