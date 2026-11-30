import { randomUUID } from 'node:crypto'
import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from './prisma-client'

/**
 * Os gatilhos de `library_events` só existem no Postgres, então este teste
 * precisa de um banco de verdade, descartável e já migrado:
 * LIBRARY_EVENTS_TEST_DB=postgresql://.../lib_history_test npx vitest run library-events
 * Sem a variável ele é pulado. Nunca usa o `DATABASE_URL` do `.env`.
 */
const TEST_DB = process.env.LIBRARY_EVENTS_TEST_DB

const PLAYED = 1
const BACKLOG = 4
const WISHLIST = 5

describe.skipIf(!TEST_DB)('library_events', () => {
  let db: PrismaClient
  const users: string[] = []
  let nextGame = 900_000_000

  beforeAll(() => {
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: TEST_DB })
    })
  })

  afterEach(async () => {
    await db.user.deleteMany({ where: { id: { in: users.splice(0) } } })
  })

  afterAll(async () => {
    await db.$disconnect()
  })

  /** O relógio do banco, com folga dos dois lados para o milissegundo. */
  async function databaseNow() {
    await new Promise(resolve => setTimeout(resolve, 5))
    const [{ now }] = await db.$queryRawUnsafe<{ now: Date }[]>(
      "SELECT timezone('utc', clock_timestamp()) AS now"
    )
    await new Promise(resolve => setTimeout(resolve, 5))
    return now
  }

  async function createUser() {
    const tag = randomUUID().slice(0, 12)
    const user = await db.user.create({
      data: {
        email: `zz_hist_${tag}@example.test`,
        userName: `zz-hist-${tag}`,
        password: 'sem-login'
      }
    })
    users.push(user.id)
    return user.id
  }

  function createGame(userId: string, status = BACKLOG) {
    return db.userGame.create({
      data: { userId, igdbId: nextGame++, userGamesStatusId: status }
    })
  }

  function createPlatform(userGameId: string, hoursPlayed: number | null) {
    return db.userGamePlatform.create({
      data: { userGameId, platform: 'STEAM', console: 'PC', hoursPlayed }
    })
  }

  async function createAccount(userId: string) {
    return db.platformAccount.create({
      data: {
        userId,
        platform: 'STEAM',
        externalId: `zz-${randomUUID()}`,
        displayName: 'zz'
      }
    })
  }

  async function events(userId: string, after = 0n) {
    const rows = await db.libraryEvent.findMany({
      where: { userId, id: { gt: after } },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }]
    })
    return rows.map(row => ({
      id: row.id,
      entity: row.entity,
      kind: row.kind,
      rowId: row.rowId,
      igdbId: row.igdbId,
      occurredAt: row.occurredAt,
      data: row.data as Record<string, unknown>
    }))
  }

  async function mark(userId: string) {
    return (await events(userId)).at(-1)?.id ?? 0n
  }

  const brief = (list: Awaited<ReturnType<typeof events>>) =>
    list.map(e => `${e.entity} ${e.kind}`)

  it('records a game that enters the library, with only the watched fields', async () => {
    const userId = await createUser()
    const game = await createGame(userId)

    const [event] = await events(userId)

    expect(event).toMatchObject({
      entity: 'GAME',
      kind: 'ADDED',
      rowId: game.id,
      igdbId: game.igdbId
    })
    expect(event.data).toEqual({
      status: BACKLOG,
      completedAt: null,
      droppedAt: null,
      lastPlayedAt: null,
      endless: false,
      hundredPercent: false
    })
  })

  it('records a status change and ignores an update that changes nothing watched', async () => {
    const userId = await createUser()
    const game = await createGame(userId)
    const start = await mark(userId)

    await db.userGame.update({
      where: { id: game.id },
      data: { updatedAt: new Date(), endlessLocked: true }
    })
    expect(await events(userId, start)).toEqual([])

    await db.userGame.update({
      where: { id: game.id },
      data: {
        userGamesStatusId: PLAYED,
        completedAt: new Date('2026-12-30T15:00:00Z')
      }
    })

    const [event, ...rest] = await events(userId, start)
    expect(rest).toEqual([])
    expect(event).toMatchObject({ entity: 'GAME', kind: 'CHANGED' })
    expect(event.data).toMatchObject({
      status: PLAYED,
      completedAt: '2026-12-30T15:00:00.000Z'
    })
  })

  it('records platform hours, a console change and the removal', async () => {
    const userId = await createUser()
    const game = await createGame(userId)
    const start = await mark(userId)

    const platform = await createPlatform(game.id, 2.5)
    await db.userGamePlatform.update({
      where: { id: platform.id },
      data: { hoursPlayed: 2.5 }
    })
    await db.userGamePlatform.update({
      where: { id: platform.id },
      data: { hoursPlayed: 10, console: 'STEAM_DECK' }
    })
    await db.userGamePlatform.delete({ where: { id: platform.id } })

    const list = await events(userId, start)
    expect(brief(list)).toEqual([
      'PLATFORM ADDED',
      'PLATFORM CHANGED',
      'PLATFORM REMOVED'
    ])
    expect(list[1].data).toEqual({
      platform: 'STEAM',
      console: 'STEAM_DECK',
      hoursPlayed: 10,
      completions: 0,
      completedAt: null,
      completedAtUnknown: false
    })
    expect(list[2].data).toMatchObject({ hoursPlayed: 10 })
  })

  it('records stats only while the game has no platform', async () => {
    const userId = await createUser()
    const game = await createGame(userId)
    const start = await mark(userId)

    await db.userGameStats.create({
      data: { userGameId: game.id, hoursPlayed: 3, completions: 1 }
    })
    await createPlatform(game.id, 3)
    await db.userGameStats.update({
      where: { userGameId: game.id },
      data: { hoursPlayed: 8 }
    })

    const list = await events(userId, start)
    expect(brief(list)).toEqual(['STATS ADDED', 'PLATFORM ADDED'])
    expect(list[0].data).toEqual({ hoursPlayed: 3, completions: 1 })
  })

  it('records the stats again when the last platform leaves, even if unchanged', async () => {
    const userId = await createUser()
    const game = await createGame(userId)
    await db.userGameStats.create({
      data: { userGameId: game.id, hoursPlayed: 7, completions: 2 }
    })
    const platform = await createPlatform(game.id, null)
    await db.userGameStats.update({
      where: { userGameId: game.id },
      data: { hoursPlayed: null, completions: 0 }
    })
    const start = await mark(userId)

    await db.userGamePlatform.delete({ where: { id: platform.id } })

    const list = await events(userId, start)
    expect(brief(list)).toEqual(['PLATFORM REMOVED', 'STATS CHANGED'])
    expect(list[1].data).toEqual({ hoursPlayed: null, completions: 0 })
  })

  it('records the hours of each linked account, including a disconnect', async () => {
    const userId = await createUser()
    const game = await createGame(userId)
    const platform = await createPlatform(game.id, null)
    const account = await createAccount(userId)
    const start = await mark(userId)

    const hours = await db.platformAccountHours.create({
      data: {
        userGamePlatformId: platform.id,
        platformAccountId: account.id,
        hoursPlayed: 40
      }
    })
    await db.platformAccountHours.update({
      where: { id: hours.id },
      data: { hoursPlayed: 41 }
    })
    await db.platformAccount.delete({ where: { id: account.id } })

    const list = await events(userId, start)
    expect(brief(list)).toEqual([
      'ACCOUNT_HOURS ADDED',
      'ACCOUNT_HOURS CHANGED',
      'ACCOUNT_HOURS REMOVED'
    ])
    expect(list[1].data).toEqual({
      platformRowId: platform.id,
      platformAccountId: account.id,
      hoursPlayed: 41
    })
  })

  it('records one removal for a deleted game and skips its cascaded rows', async () => {
    const userId = await createUser()
    const game = await createGame(userId, WISHLIST)
    const platform = await createPlatform(game.id, 1)
    await db.userGameStats.create({ data: { userGameId: game.id } })
    const account = await createAccount(userId)
    await db.platformAccountHours.create({
      data: {
        userGamePlatformId: platform.id,
        platformAccountId: account.id,
        hoursPlayed: 1
      }
    })
    const start = await mark(userId)

    await db.userGame.delete({ where: { id: game.id } })

    const list = await events(userId, start)
    expect(brief(list)).toEqual(['GAME REMOVED'])
    expect(list[0].data).toMatchObject({ status: WISHLIST })
  })

  it('lets a whole account be deleted and takes its history with it', async () => {
    const userId = await createUser()
    for (let i = 0; i < 3; i++) {
      const game = await createGame(userId)
      const platform = await createPlatform(game.id, 5)
      await db.userGameStats.create({ data: { userGameId: game.id } })
      const account = await createAccount(userId)
      await db.platformAccountHours.create({
        data: {
          userGamePlatformId: platform.id,
          platformAccountId: account.id,
          hoursPlayed: 5
        }
      })
    }
    expect((await events(userId)).length).toBeGreaterThan(0)

    await db.user.delete({ where: { id: userId } })

    expect(await events(userId)).toEqual([])
  })

  it('stamps the event in UTC even when the session uses another time zone', async () => {
    const userId = await createUser()
    const before = Date.now()

    await db.$transaction(async tx => {
      await tx.$executeRawUnsafe("SET LOCAL TIME ZONE 'America/Sao_Paulo'")
      await tx.userGame.create({
        data: { userId, igdbId: nextGame++, userGamesStatusId: BACKLOG }
      })
    })

    const [event] = await events(userId)
    expect(Math.abs(event.occurredAt.getTime() - before)).toBeLessThan(60_000)
  })

  it('lets the state at a past moment be rebuilt', async () => {
    const userId = await createUser()
    const game = await createGame(userId)
    const platform = await createPlatform(game.id, 10)
    const cutoff = await databaseNow()
    await db.userGamePlatform.update({
      where: { id: platform.id },
      data: { hoursPlayed: 25 }
    })

    const last = await db.libraryEvent.findFirst({
      where: { rowId: platform.id, occurredAt: { lt: cutoff } },
      orderBy: { id: 'desc' }
    })

    expect(last?.data).toMatchObject({ hoursPlayed: 10 })
  })

  it('keeps the order of the writes when an older transaction writes last', async () => {
    const userId = await createUser()
    const game = await createGame(userId)

    await db.$transaction(async tx => {
      await tx.$executeRawUnsafe('SELECT 1')
      await databaseNow()
      await db.userGame.update({
        where: { id: game.id },
        data: { userGamesStatusId: PLAYED }
      })
      await tx.userGame.update({
        where: { id: game.id },
        data: { userGamesStatusId: WISHLIST }
      })
    })

    const byTime = await events(userId)
    const byId = [...byTime].sort((a, b) => Number(a.id - b.id))
    expect(byTime.map(e => e.data.status)).toEqual([BACKLOG, PLAYED, WISHLIST])
    expect(byId.map(e => e.data.status)).toEqual([BACKLOG, PLAYED, WISHLIST])
  })
})
