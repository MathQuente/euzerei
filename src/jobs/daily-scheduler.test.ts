import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../database/db', () => ({ prisma: {} }))

import { DailyJob } from './daily-scheduler'

function build(options: { claimed?: boolean; now?: string } = {}) {
  const repository = {
    claim: vi.fn().mockResolvedValue(options.claimed ?? true),
    complete: vi.fn().mockResolvedValue(undefined),
    release: vi.fn().mockResolvedValue(undefined)
  }
  const run = vi.fn().mockResolvedValue(undefined)
  const now = new Date(options.now ?? '2026-12-10T02:00:00Z')
  const job = new DailyJob({
    name: 'releases',
    run,
    repository,
    now: () => now,
    intervalMs: 1000
  })
  return { job, repository, run, now }
}

describe('DailyJob', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('claims the Brasília day, runs and marks it done', async () => {
    const { job, repository, run, now } = build()

    await job.tick()

    expect(repository.claim).toHaveBeenCalledWith('releases', '2026-12-09', now)
    expect(run).toHaveBeenCalledWith(now)
    expect(repository.complete).toHaveBeenCalledWith('releases', '2026-12-09')
    expect(repository.release).not.toHaveBeenCalled()
  })

  it('does nothing when the day is done or another instance has it', async () => {
    const { job, repository, run } = build({ claimed: false })

    await job.tick()

    expect(run).not.toHaveBeenCalled()
    expect(repository.complete).not.toHaveBeenCalled()
  })

  it('releases the claim on failure so the next tick retries', async () => {
    const { job, repository, run } = build()
    run.mockRejectedValue(new Error('igdb down'))

    await expect(job.tick()).resolves.toBeUndefined()

    expect(repository.complete).not.toHaveBeenCalled()
    expect(repository.release).toHaveBeenCalledWith('releases')
  })

  it('never throws, even when the database is down', async () => {
    const { job, repository, run } = build()
    repository.claim.mockRejectedValue(new Error('db'))
    await expect(job.tick()).resolves.toBeUndefined()

    repository.claim.mockResolvedValue(true)
    run.mockRejectedValue(new Error('x'))
    repository.release.mockRejectedValue(new Error('db'))
    await expect(job.tick()).resolves.toBeUndefined()
  })

  it('does not start a second run while one is going', async () => {
    const { job, run } = build()
    let finish = () => {}
    run.mockImplementation(
      () => new Promise<void>(resolve => (finish = resolve))
    )

    const first = job.tick()
    await vi.advanceTimersByTimeAsync(0)
    await job.tick()
    finish()
    await first

    expect(run).toHaveBeenCalledTimes(1)
  })

  it('ticks on start and on every interval, until stopped', async () => {
    const { job, repository } = build({ claimed: false })

    job.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(repository.claim).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2000)
    expect(repository.claim).toHaveBeenCalledTimes(3)

    job.stop()
    await vi.advanceTimersByTimeAsync(5000)
    expect(repository.claim).toHaveBeenCalledTimes(3)
  })
})
