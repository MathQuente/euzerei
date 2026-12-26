import fastify from 'fastify'
import rateLimit from '@fastify/rate-limit'
import { setupZodTypeProvider } from './validator-compiler'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { userRateLimit } from './user-rate-limit'

describe('userRateLimit', () => {
  it('keys by the authenticated user and counts invalid requests too', async () => {
    const app = fastify()
    setupZodTypeProvider(app)
    await app.register(rateLimit, { max: 100 })
    app.post(
      '/report',
      {
        preValidation: async request => {
          request.user = { userId: String(request.headers['x-user']) } as never
        },
        schema: { body: z.object({ reason: z.string() }) },
        config: { rateLimit: userRateLimit('report', 1) }
      },
      async () => ({})
    )
    const send = (user: string) =>
      app.inject({
        method: 'POST',
        url: '/report',
        headers: { 'x-user': user },
        payload: {}
      })

    expect((await send('a')).statusCode).toBe(400)
    expect((await send('a')).statusCode).toBe(429)
    expect((await send('b')).statusCode).toBe(400)
    await app.close()
  })
})
