import { JobRunRepository } from '../repositories/job-run.repository'
import { startOfBrasiliaDay } from '../utils/brasilia-time'

const DEFAULT_INTERVAL_MS = 30 * 60 * 1000

interface DailyJobOptions {
  name: string
  run: (now: Date) => Promise<unknown>
  repository?: Pick<JobRunRepository, 'claim' | 'complete' | 'release'>
  now?: () => Date
  intervalMs?: number
}

/**
 * Roda uma vez por dia (de Brasília), dentro da própria API: tenta ao subir e
 * a cada meia hora, então um dia perdido é recuperado quando ela volta. Não usa
 * fila nem Redis.
 */
export class DailyJob {
  private timer: ReturnType<typeof setInterval> | null = null
  private running = false

  constructor(private options: DailyJobOptions) {}

  start() {
    void this.tick()
    this.timer = setInterval(
      () => void this.tick(),
      this.options.intervalMs ?? DEFAULT_INTERVAL_MS
    )
    this.timer.unref?.()
  }

  /** Só para o relógio: uma execução em andamento não segura o desligamento. */
  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  async tick() {
    if (this.running) return
    this.running = true
    const { name, run } = this.options
    const repository = this.options.repository ?? new JobRunRepository()
    try {
      const now = this.options.now?.() ?? new Date()
      const day = startOfBrasiliaDay(now).toISOString().slice(0, 10)
      if (!(await repository.claim(name, day, now))) return
      try {
        await run(now)
        await repository.complete(name, day)
      } catch (error) {
        logFailure(name, error)
        await repository.release(name)
      }
    } catch (error) {
      logFailure(name, error)
    } finally {
      this.running = false
    }
  }
}

function logFailure(name: string, error: unknown) {
  console.error('[DailyJob] failed', {
    job: name,
    error: error instanceof Error ? error.message : 'unknown error'
  })
}
