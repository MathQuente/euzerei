import { FastifyInstance } from 'fastify'
import { ZodTypeProvider } from 'fastify-type-provider-zod'
import { AdminImportRunsController } from '../controllers/admin-import-runs.controller'
import { AdminImportsController } from '../controllers/admin-imports.controller'
import { importQueues, importQueuesRedis } from '../queues/import-queues'
import { AdminRepository } from '../repositories/admin.repository'
import { ImportQueueRepository } from '../repositories/import-queue.repository'
import { AdminImportRunsService } from '../services/admin-import-runs.service'
import { AdminImportsService } from '../services/admin-imports.service'
import {
  ImportListQuerySchema,
  ImportRunsSummaryQuerySchema
} from '../schemas/admin-imports.schema'
import {
  QueueStoreParamsSchema,
  FailedJobParamsSchema,
  FailedJobsQuerySchema
} from '../schemas/admin-queues.schema'

let shared: AdminImportsController | undefined
let sharedRuns: AdminImportRunsController | undefined

function buildController() {
  shared ??= new AdminImportsController(
    new AdminImportsService(
      new ImportQueueRepository(importQueues, importQueuesRedis),
      new AdminRepository()
    )
  )
  return shared
}

export async function adminImportsRoutes(app: FastifyInstance) {
  const controller = buildController()
  sharedRuns ??= new AdminImportRunsController(new AdminImportRunsService())
  const runs = sharedRuns
  const typed = app.withTypeProvider<ZodTypeProvider>()

  typed.get(
    '/',
    { schema: { querystring: ImportListQuerySchema } },
    async (request, reply) => controller.list(request, reply)
  )
  typed.get('/summary', async (request, reply) =>
    controller.summary(request, reply)
  )
  typed.get('/failures', async (request, reply) =>
    controller.failures(request, reply)
  )
  typed.get(
    '/runs/summary',
    { schema: { querystring: ImportRunsSummaryQuerySchema } },
    async (request, reply) => runs.summary(request, reply)
  )
}

export async function adminQueuesRoutes(app: FastifyInstance) {
  const controller = buildController()

  app
    .withTypeProvider<ZodTypeProvider>()
    .get('/', async (request, reply) => controller.queues(request, reply))
    .get(
      '/failed',
      { schema: { querystring: FailedJobsQuerySchema } },
      async (request, reply) => controller.failedJobs(request, reply)
    )
    .post(
      '/:store/jobs/:id/retry',
      { schema: { params: FailedJobParamsSchema } },
      async (request, reply) => controller.retryJob(request, reply)
    )
    .delete(
      '/:store/jobs/:id',
      { schema: { params: FailedJobParamsSchema } },
      async (request, reply) => controller.discardJob(request, reply)
    )
    .post(
      '/:store/pause',
      { schema: { params: QueueStoreParamsSchema } },
      async (request, reply) => controller.pauseQueue(request, reply)
    )
    .post(
      '/:store/resume',
      { schema: { params: QueueStoreParamsSchema } },
      async (request, reply) => controller.resumeQueue(request, reply)
    )
}
