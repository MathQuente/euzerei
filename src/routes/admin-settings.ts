import { FastifyInstance } from 'fastify'
import { ZodTypeProvider } from 'fastify-type-provider-zod'
import { AdminSettingsController } from '../controllers/admin-settings.controller'
import { AdminSettingsService } from '../services/admin-settings.service'
import { AdminUpdateSettingsBodySchema } from '../schemas/admin-settings.schema'

export async function adminSettingsRoutes(app: FastifyInstance) {
  const controller = new AdminSettingsController(new AdminSettingsService())
  const typed = app.withTypeProvider<ZodTypeProvider>()

  typed.get('/', async (request, reply) => controller.get(request, reply))
  typed.put(
    '/',
    { schema: { body: AdminUpdateSettingsBodySchema } },
    async (request, reply) => controller.update(request, reply)
  )
}
