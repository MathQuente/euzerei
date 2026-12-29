import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { format, resolveConfig } from 'prettier'

const OUTPUT = resolve(__dirname, '../../docs/openapi.json')

const PLACEHOLDER_ENV = {
  DATABASE_URL: 'postgresql://docs:docs@127.0.0.1:1/docs',
  REDIS_URL: 'redis://127.0.0.1:1',
  SECRET_JWT_KEY: 'openapi-generation-only-placeholder-key',
  FRONTEND_URL: 'http://localhost:5173',
  GOOGLE_CLIENT_ID: 'docs',
  GOOGLE_CLIENT_SECRET: 'docs',
  GOOGLE_OAUTH_CALLBACK_URL: 'http://localhost:5173/google',
  DISCORD_CLIENT_ID: 'docs',
  DISCORD_CLIENT_SECRET: 'docs',
  DISCORD_OAUTH_CALLBACK_URL: 'http://localhost:5173/discord'
}

async function main() {
  Object.assign(process.env, PLACEHOLDER_ENV)
  const { buildApp } = await import('../app.js')
  const app = await buildApp({ openapi: true })
  await app.ready()

  const config = await resolveConfig(OUTPUT)
  const json = await format(JSON.stringify(app.swagger()), {
    ...config,
    filepath: OUTPUT
  })
  await writeFile(OUTPUT, json)
}

main().then(
  () => process.exit(0),
  error => {
    console.error(error)
    process.exit(1)
  }
)
