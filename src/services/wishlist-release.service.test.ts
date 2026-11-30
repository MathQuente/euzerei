import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../database/db', () => ({ prisma: {} }))

import { WishlistReleaseService } from './wishlist-release.service'

const DAY = 86_400
const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 1000

type Candidate = {
  igdbId: number
  releaseDate: number | null
  releaseDatePrecision: string | null
  gameStatus: number | null
}

const candidate = (extra: Partial<Candidate> = {}): Candidate => ({
  igdbId: 1,
  releaseDate: day('2026-12-20'),
  releaseDatePrecision: 'day',
  gameStatus: null,
  ...extra
})

const igdbRow = (
  releaseDate: number | null,
  format: number | undefined = 0,
  gameStatus: number | null = null
) => ({
  releaseDate,
  releaseDates:
    releaseDate === null
      ? undefined
      : [{ date: releaseDate, date_format: format }],
  gameStatus
})

function build(options: {
  now?: string
  candidates?: Candidate[]
  igdb?: Map<number, ReturnType<typeof igdbRow>>
}) {
  const releases = {
    findCandidates: vi.fn().mockResolvedValue(options.candidates ?? []),
    updateReleases: vi.fn().mockImplementation(async rows => rows.length),
    createNotifications: vi.fn().mockResolvedValue(2)
  }
  const notifications = { deleteAllOlderThan: vi.fn().mockResolvedValue(5) }
  const igdb = {
    getReleaseInfoWithDatesByIds: vi
      .fn()
      .mockResolvedValue(options.igdb ?? new Map())
  }
  const now = new Date(options.now ?? '2026-12-10T12:00:00Z')
  const service = new WishlistReleaseService(releases, notifications, igdb)
  return { service, releases, notifications, igdb, now }
}

describe('WishlistReleaseService', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('rechecks wishlisted games undated or dated from 30 days ago on', async () => {
    const { service, releases, igdb, now } = build({
      candidates: [candidate({ igdbId: 7 }), candidate({ igdbId: 9 })]
    })

    await service.run(now)

    expect(releases.findCandidates).toHaveBeenCalledWith(day('2026-11-10'))
    expect(igdb.getReleaseInfoWithDatesByIds).toHaveBeenCalledWith([7, 9])
  })

  it.each([
    ['2026-12-10T02:59:59Z', '2026-12-09'],
    ['2026-12-10T03:00:00Z', '2026-12-10'],
    ['2026-12-10T23:00:00Z', '2026-12-10']
  ])('at %s today in Brasília is %s', async (instant, today) => {
    const { service, releases, now } = build({ now: instant })

    await service.run(now)

    const last = day(today) / DAY
    expect(releases.createNotifications).toHaveBeenCalledWith({
      firstDay: last - 3,
      lastDay: last,
      now
    })
  })

  async function updatesFor(
    cached: Candidate,
    fresh: ReturnType<typeof igdbRow> | undefined
  ) {
    const { service, releases, now } = build({
      candidates: [cached],
      igdb: new Map(fresh ? [[cached.igdbId, fresh]] : [])
    })
    await service.run(now)
    return releases.updateReleases.mock.calls[0][0]
  }

  it('writes nothing when IGDB agrees with the cache', async () => {
    expect(await updatesFor(candidate(), igdbRow(day('2026-12-20')))).toEqual(
      []
    )
  })

  it('writes a new date with the precision IGDB gives', async () => {
    expect(
      await updatesFor(candidate(), igdbRow(day('2026-12-31'), 2))
    ).toEqual([
      {
        igdbId: 1,
        releaseDate: day('2026-12-31'),
        releaseDatePrecision: 'year',
        gameStatus: null
      }
    ])
  })

  it('fills a missing precision and a changed status', async () => {
    expect(
      await updatesFor(
        candidate({ releaseDatePrecision: null }),
        igdbRow(day('2026-12-20'), 0, 6)
      )
    ).toEqual([
      {
        igdbId: 1,
        releaseDate: day('2026-12-20'),
        releaseDatePrecision: 'day',
        gameStatus: 6
      }
    ])
  })

  it('keeps the cached precision when IGDB sends no format for the same date', async () => {
    expect(
      await updatesFor(candidate(), {
        releaseDate: day('2026-12-20'),
        releaseDates: undefined,
        gameStatus: null
      })
    ).toEqual([])
  })

  it('keeps a date IGDB dropped, but no longer as an exact one', async () => {
    expect(await updatesFor(candidate(), igdbRow(null))).toEqual([
      {
        igdbId: 1,
        releaseDate: day('2026-12-20'),
        releaseDatePrecision: 'tbd',
        gameStatus: null
      }
    ])
  })

  it('erases a dropped date when IGDB says released', async () => {
    expect(await updatesFor(candidate(), igdbRow(null, 0, 0))).toEqual([
      {
        igdbId: 1,
        releaseDate: null,
        releaseDatePrecision: null,
        gameStatus: 0
      }
    ])
  })

  it('leaves an undated game IGDB still does not date', async () => {
    expect(
      await updatesFor(
        candidate({ releaseDate: null, releaseDatePrecision: null }),
        igdbRow(null)
      )
    ).toEqual([])
  })

  it('leaves alone a game IGDB did not return', async () => {
    expect(await updatesFor(candidate(), undefined)).toEqual([])
  })

  it('removes notifications older than 90 days and reports what it did', async () => {
    const { service, notifications, now } = build({
      candidates: [candidate()]
    })

    await expect(service.run(now)).resolves.toEqual({
      checked: 1,
      updated: 0,
      notified: 2,
      purged: 5
    })
    expect(notifications.deleteAllOlderThan).toHaveBeenCalledWith(
      new Date('2026-09-11T12:00:00Z')
    )
  })

  it('fails without writing or notifying when IGDB fails, but still cleans up', async () => {
    const { service, releases, notifications, igdb, now } = build({
      candidates: [candidate()]
    })
    igdb.getReleaseInfoWithDatesByIds.mockRejectedValue(new Error('igdb'))

    await expect(service.run(now)).rejects.toThrow('igdb')
    expect(releases.updateReleases).not.toHaveBeenCalled()
    expect(releases.createNotifications).not.toHaveBeenCalled()
    expect(notifications.deleteAllOlderThan).toHaveBeenCalled()
  })
})
