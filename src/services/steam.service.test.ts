import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { Prisma } from '../database/prisma-client'
import {
  SteamService,
  addFamilySharedGames,
  earliestWishlistItem
} from './steam.service'
import { SteamApiError, SteamApiService } from './steam-api.service'
import { IGDBService } from './igdb.service'
import { UserRepository } from '../repositories/users.repository'
import { GameCacheService } from './game-cache.service'
import { AccountLimitError, ClientError } from '../errors/client-error'
import { steamImportQueue } from '../queues/steam-import.queue'
import { ImportEmailGate } from '../queues/import-email-gate'
import {
  fakePlatformService,
  FakePlatformRepository
} from '../test-utils/fake-platform-service'

function fakeUserRepository(
  overrides: Partial<UserRepository> = {}
): UserRepository {
  return {
    findUserById: vi.fn().mockResolvedValue({ id: 'user-1' }),
    listAccounts: vi.fn().mockResolvedValue([
      {
        id: 'steam-acc-1',
        externalId: '76561197960287930',
        displayName: 'Gamer'
      }
    ]),
    findAccount: vi.fn().mockResolvedValue(null),
    addAccount: vi
      .fn()
      .mockResolvedValue({ id: 'steam-acc-2', displayName: 'x' }),
    updateAccountName: vi.fn().mockResolvedValue(null),
    markHundredPercentFromImport: vi.fn().mockResolvedValue(true),
    recordLastPlayed: vi.fn().mockResolvedValue(undefined),
    ...overrides
  } as unknown as UserRepository
}

function fakeGameCacheService(
  overrides: Partial<GameCacheService> = {}
): GameCacheService {
  return {
    cacheMany: vi.fn().mockResolvedValue(undefined),
    ...overrides
  } as unknown as GameCacheService
}

let lastPlatformRepository: FakePlatformRepository

function platformServiceFor(userRepository: UserRepository) {
  const fake = fakePlatformService(userRepository)
  lastPlatformRepository = fake.platformRepository
  return fake.service
}

beforeEach(() => {
  vi.spyOn(SteamApiService, 'getAchievementSchema').mockResolvedValue(null)
  vi.spyOn(SteamApiService, 'getPersonaName').mockResolvedValue(null)
  vi.spyOn(SteamApiService, 'getWishlist').mockResolvedValue([])
  vi.spyOn(SteamApiService, 'getUnlockedAchievementTexts').mockResolvedValue(
    null
  )
  vi.spyOn(SteamApiService, 'getRecentlyPlayedGames').mockResolvedValue([])
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('SteamService.connectSteam', () => {
  const STEAM_ID = '76561197960287930'

  function build(overrides: Partial<UserRepository> = {}) {
    const userRepository = fakeUserRepository(overrides)
    const service = new SteamService(
      userRepository,
      fakeGameCacheService(),
      platformServiceFor(userRepository)
    )
    return { service, userRepository }
  }

  it('adds the verified SteamID64 as an account named after the persona', async () => {
    vi.spyOn(SteamApiService, 'getPersonaName').mockResolvedValue('MathQuente')
    const { service, userRepository } = build({
      listAccounts: vi.fn().mockResolvedValue([])
    })

    const result = await service.connectSteam('user-1', STEAM_ID)

    expect(userRepository.addAccount).toHaveBeenCalledWith(
      'user-1',
      'STEAM',
      { externalId: STEAM_ID, displayName: 'MathQuente' },
      2
    )
    expect(result).toEqual({ steamId: STEAM_ID })
  })

  it('names the account after the SteamID64 when the persona lookup fails', async () => {
    vi.spyOn(SteamApiService, 'getPersonaName').mockRejectedValue(
      new Error('steam down')
    )
    const { service, userRepository } = build({
      listAccounts: vi.fn().mockResolvedValue([])
    })

    await service.connectSteam('user-1', STEAM_ID)

    expect(userRepository.addAccount).toHaveBeenCalledWith(
      'user-1',
      'STEAM',
      { externalId: STEAM_ID, displayName: STEAM_ID },
      2
    )
  })

  it('relinking an account the user already has is idempotent and refreshes the name', async () => {
    vi.spyOn(SteamApiService, 'getPersonaName').mockResolvedValue('New name')
    const { service, userRepository } = build({
      findAccount: vi.fn().mockResolvedValue({
        id: 'acc-1',
        userId: 'user-1',
        displayName: 'Old'
      })
    })

    const result = await service.connectSteam('user-1', STEAM_ID)

    expect(userRepository.addAccount).not.toHaveBeenCalled()
    expect(userRepository.updateAccountName).toHaveBeenCalledWith(
      'acc-1',
      'New name'
    )
    expect(result).toEqual({ steamId: STEAM_ID })
  })

  it('throws 409 when the Steam account belongs to another user', async () => {
    const { service, userRepository } = build({
      findAccount: vi
        .fn()
        .mockResolvedValue({ id: 'acc-9', userId: 'user-2', displayName: 'X' })
    })

    await expect(
      service.connectSteam('user-1', STEAM_ID)
    ).rejects.toMatchObject({
      statusCode: 409
    })
    expect(userRepository.addAccount).not.toHaveBeenCalled()
  })

  it('throws 409 when a concurrent link wins the unique SteamID64', async () => {
    const duplicate = new Prisma.PrismaClientKnownRequestError('dup', {
      code: 'P2002',
      clientVersion: 'test'
    })
    const { service } = build({
      listAccounts: vi.fn().mockResolvedValue([]),
      addAccount: vi.fn().mockRejectedValue(duplicate)
    })

    await expect(
      service.connectSteam('user-1', STEAM_ID)
    ).rejects.toMatchObject({
      statusCode: 409
    })
  })

  it('treats a concurrent link of the same account by the same user as already linked', async () => {
    const duplicate = new Prisma.PrismaClientKnownRequestError('dup', {
      code: 'P2002',
      clientVersion: 'test'
    })
    const { service } = build({
      listAccounts: vi.fn().mockResolvedValue([]),
      addAccount: vi.fn().mockRejectedValue(duplicate),
      findAccount: vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({
        id: 'acc-1',
        userId: 'user-1',
        displayName: 'Gamer'
      })
    })

    await expect(service.connectSteam('user-1', STEAM_ID)).resolves.toEqual({
      steamId: STEAM_ID
    })
  })

  it('refuses a third account without calling Steam or adding anything', async () => {
    const persona = vi.spyOn(SteamApiService, 'getPersonaName')
    const { service, userRepository } = build({
      listAccounts: vi.fn().mockResolvedValue([
        { id: 'a1', externalId: '1', displayName: 'A' },
        { id: 'a2', externalId: '2', displayName: 'B' }
      ])
    })

    await expect(
      service.connectSteam('user-1', STEAM_ID)
    ).rejects.toBeInstanceOf(AccountLimitError)
    expect(userRepository.addAccount).not.toHaveBeenCalled()
    expect(persona).not.toHaveBeenCalled()
  })

  it('refuses the account when a concurrent link took the last slot', async () => {
    const { service } = build({
      listAccounts: vi.fn().mockResolvedValue([]),
      addAccount: vi.fn().mockResolvedValue(null)
    })

    await expect(
      service.connectSteam('user-1', STEAM_ID)
    ).rejects.toBeInstanceOf(AccountLimitError)
  })
})

describe('SteamService.disconnectSteam', () => {
  it('removes the account through the platform service, scoped to Steam', async () => {
    const removeAccount = vi.fn().mockResolvedValue(undefined)
    const service = new SteamService(
      fakeUserRepository(),
      fakeGameCacheService(),
      { removeAccount } as never
    )

    await service.disconnectSteam('user-1', 'acc-1')

    expect(removeAccount).toHaveBeenCalledWith('user-1', 'acc-1', 'STEAM')
  })
})

describe('SteamService.enqueueImport', () => {
  it('throws when the user has not connected Steam yet', async () => {
    const userRepository = fakeUserRepository({
      listAccounts: vi.fn().mockResolvedValue([])
    })
    const service = new SteamService(
      userRepository,
      fakeGameCacheService(),
      platformServiceFor(userRepository)
    )

    await expect(service.enqueueImport('user-1')).rejects.toThrow(ClientError)
  })

  it('throws 409 when a job is already waiting/active', async () => {
    vi.spyOn(ImportEmailGate.prototype, 'assert').mockResolvedValue()
    const userRepository = fakeUserRepository({
      findUserById: vi.fn().mockResolvedValue({ id: 'user-1' })
    })
    vi.spyOn(steamImportQueue, 'getJob').mockResolvedValue({
      getState: vi.fn().mockResolvedValue('active')
    } as never)
    const service = new SteamService(
      userRepository,
      fakeGameCacheService(),
      platformServiceFor(userRepository)
    )

    await expect(service.enqueueImport('user-1')).rejects.toMatchObject({
      statusCode: 409
    })
  })
})

let communityTextsSpy: ReturnType<typeof vi.spyOn>

describe('SteamService.runImport', () => {
  beforeEach(() => {
    vi.spyOn(IGDBService, 'getTimeToBeatByGameIds').mockResolvedValue(new Map())
  })

  async function importSingleGame({
    playtimeMinutes,
    normallySeconds,
    achieved,
    total,
    genres = [],
    gameModes = [{ name: 'Single player' }],
    timeToBeatFails = false,
    achievedApiNames = [],
    communityTexts = null,
    schema = null,
    globalPercentages = null
  }: {
    playtimeMinutes: number
    normallySeconds?: number
    achieved: number
    total: number
    genres?: { name: string }[]
    gameModes?: { name: string }[]
    timeToBeatFails?: boolean
    achievedApiNames?: string[]
    communityTexts?: Map<string, string> | null
    schema?: Map<string, string> | null
    globalPercentages?: Map<string, number> | null
  }) {
    const userRepository = fakeUserRepository({
      findUserById: vi.fn().mockResolvedValue({ id: 'user-1' }),
      findUserGame: vi.fn().mockResolvedValue(null),
      addGameToUserLibrary: vi.fn().mockResolvedValue({ igdbId: 7 }),
      createUserGameStats: vi.fn().mockResolvedValue({ completions: 1 }),
      recordLastPlayed: vi.fn().mockResolvedValue(undefined),
      upsertUserGameHours: vi.fn().mockResolvedValue({ hoursPlayed: 1 })
    })
    vi.spyOn(SteamApiService, 'getOwnedGames').mockResolvedValue([
      {
        appid: 1174180,
        name: 'Game',
        playtime_forever: playtimeMinutes,
        rtime_last_played: 0
      }
    ])
    vi.spyOn(IGDBService, 'getGamesBySteamAppIds').mockResolvedValue([
      {
        appId: 1174180,
        game: { id: 7, name: 'Game', genres, game_modes: gameModes }
      }
    ] as never)
    vi.spyOn(SteamApiService, 'getPlayerAchievements').mockResolvedValue({
      achieved,
      total,
      achievedApiNames,
      unlockTimesByName: new Map()
    })
    vi.spyOn(
      SteamApiService,
      'getGlobalAchievementPercentages'
    ).mockResolvedValue(globalPercentages)
    vi.spyOn(SteamApiService, 'getAchievementSchema').mockResolvedValue(schema)
    communityTextsSpy = vi
      .spyOn(SteamApiService, 'getUnlockedAchievementTexts')
      .mockResolvedValue(communityTexts)
    const timeToBeat = vi.spyOn(IGDBService, 'getTimeToBeatByGameIds')
    if (timeToBeatFails) timeToBeat.mockRejectedValue(new Error('igdb down'))
    else
      timeToBeat.mockResolvedValue(
        normallySeconds ? new Map([[7, normallySeconds]]) : new Map()
      )

    const service = new SteamService(
      userRepository,
      fakeGameCacheService(),
      platformServiceFor(userRepository)
    )
    await service.runImport('user-1')

    return userRepository.addGameToUserLibrary as ReturnType<typeof vi.fn>
  }

  it('marks a new game as PLAYED when playtime reaches the usual time to beat and enough achievements are earned, if it was not opened recently', async () => {
    const addGame = await importSingleGame({
      playtimeMinutes: 108 * 60,
      normallySeconds: 89.5 * 3600,
      achieved: 20,
      total: 51
    })

    expect(addGame).toHaveBeenCalledWith(
      expect.objectContaining({ igdbId: 7, statusIds: 1 })
    )
  })

  it('keeps a game out of PLAYED when its main story achievement is still locked (Shadow of the Tomb Raider-shaped)', async () => {
    const addGame = await importSingleGame({
      playtimeMinutes: 25.5 * 60,
      normallySeconds: 22.1 * 3600,
      achieved: 52,
      total: 99,
      achievedApiNames: ['ACH_A'],
      schema: new Map([
        ['ACH_A', 'Complete 3 main game Challenge Tombs'],
        ['TheLesserEvil', 'Finish the main storyline']
      ])
    })

    expect(addGame).toHaveBeenCalledWith(
      expect.objectContaining({ igdbId: 7, statusIds: 4 })
    )
  })

  it('marks the game as PLAYED when the main story achievement is unlocked', async () => {
    const addGame = await importSingleGame({
      playtimeMinutes: 25.5 * 60,
      normallySeconds: 22.1 * 3600,
      achieved: 52,
      total: 99,
      achievedApiNames: ['TheLesserEvil'],
      schema: new Map([['TheLesserEvil', 'Finish the main storyline']])
    })

    expect(addGame).toHaveBeenCalledWith(
      expect.objectContaining({ igdbId: 7, statusIds: 1 })
    )
  })

  it('keeps a game with no practical end out of PLAYED (Sea of Thieves-shaped)', async () => {
    const addGame = await importSingleGame({
      playtimeMinutes: 22.1 * 60,
      normallySeconds: 2020 * 3600,
      achieved: 54,
      total: 293
    })

    expect(addGame).toHaveBeenCalledWith(
      expect.objectContaining({ igdbId: 7, statusIds: 4 })
    )
  })

  it.each([
    ['few achievements are earned', { achieved: 8, total: 51 }, 90 * 3600],
    [
      'playtime is below the time to beat',
      { achieved: 15, total: 51 },
      200 * 3600
    ],
    ['the time to beat is unknown', { achieved: 15, total: 51 }, undefined]
  ])(
    'keeps a new game out of PLAYED when %s',
    async (_label, ach, normally) => {
      const addGame = await importSingleGame({
        playtimeMinutes: 100 * 60,
        normallySeconds: normally,
        ...ach
      })

      expect(addGame).toHaveBeenCalledWith(
        expect.objectContaining({ igdbId: 7, statusIds: 4 })
      )
    }
  )

  it('still imports the game when the time to beat lookup fails', async () => {
    const addGame = await importSingleGame({
      playtimeMinutes: 100 * 60,
      achieved: 5,
      total: 51,
      timeToBeatFails: true
    })

    expect(addGame).toHaveBeenCalledWith(
      expect.objectContaining({ igdbId: 7, statusIds: 4 })
    )
  })

  it('marks a game as played from a hidden achievement described only on the community page (Yakuza Kiwami-shaped)', async () => {
    const addGame = await importSingleGame({
      playtimeMinutes: 23 * 60,
      achieved: 21,
      total: 55,
      achievedApiNames: ['38_Thank_You', '12_Tell_Me_A_Story'],
      communityTexts: new Map([
        ['38_thank_you', 'Thank You! Completed the final chapter.'],
        ['12_tell_me_a_story', 'Tell Me a Story Completed 10 substories.']
      ])
    })

    expect(communityTextsSpy).toHaveBeenCalledWith('76561197960287930', 1174180)
    expect(addGame).toHaveBeenCalledWith(
      expect.objectContaining({ igdbId: 7, statusIds: 1 })
    )
  })

  it('does not ask the community page when the schema already shows a finishing achievement', async () => {
    await importSingleGame({
      playtimeMinutes: 20 * 60,
      achieved: 10,
      total: 40,
      achievedApiNames: ['END'],
      schema: new Map([['END', 'Watch the credits']])
    })

    expect(communityTextsSpy).not.toHaveBeenCalled()
  })

  it('does not ask the community page for a game with too few earned achievements', async () => {
    await importSingleGame({
      playtimeMinutes: 20 * 60,
      achieved: 3,
      total: 40,
      achievedApiNames: ['A']
    })

    expect(communityTextsSpy).not.toHaveBeenCalled()
  })

  it('keeps a game out of played when the community texts do not describe an ending', async () => {
    const addGame = await importSingleGame({
      playtimeMinutes: 5 * 60,
      achieved: 6,
      total: 55,
      achievedApiNames: ['A'],
      communityTexts: new Map([['a', 'Tutorial Complete the tutorial.']])
    })

    expect(addGame).toHaveBeenCalledWith(
      expect.objectContaining({ igdbId: 7, statusIds: 4 })
    )
  })

  it('analyses a single-player sport game by achievements (Punch Club-shaped)', async () => {
    const addGame = await importSingleGame({
      playtimeMinutes: 20 * 60,
      achieved: 36,
      total: 47,
      genres: [{ name: 'Sport' }, { name: 'Strategy' }]
    })

    expect(addGame).toHaveBeenCalledWith(
      expect.objectContaining({ igdbId: 7, statusIds: 1 })
    )
  })

  it('does not read achievements for a multiplayer sport game', async () => {
    const addGame = await importSingleGame({
      playtimeMinutes: 90 * 60,
      achieved: 36,
      total: 40,
      genres: [{ name: 'Sport' }],
      gameModes: [{ name: 'Single player' }, { name: 'Multiplayer' }]
    })

    expect(addGame).toHaveBeenCalledWith(
      expect.objectContaining({ igdbId: 7, statusIds: 4 })
    )
  })

  it('imports matched games, updates existing ones, and lists unmatched by name', async () => {
    const userRepository = fakeUserRepository({
      findUserById: vi.fn().mockResolvedValue({ id: 'user-1' }),
      findUserGame: vi
        .fn()
        .mockImplementation((igdbId: number) =>
          Promise.resolve(
            igdbId === 999 ? { igdbId, UserGamesStatus: { id: 4 } } : null
          )
        ),
      addGameToUserLibrary: vi.fn().mockResolvedValue({ igdbId: 1 }),
      createUserGameStats: vi.fn().mockResolvedValue({ completions: 1 }),
      recordLastPlayed: vi.fn().mockResolvedValue(undefined),
      upsertUserGameHours: vi.fn().mockResolvedValue({ hoursPlayed: 1 })
    })
    const gameCacheService = fakeGameCacheService()

    const oneDayAgo = Math.floor(Date.now() / 1000) - 24 * 60 * 60

    vi.spyOn(SteamApiService, 'getOwnedGames').mockResolvedValue([
      { appid: 440, name: 'Team Fortress 2', playtime_forever: 0 },
      {
        appid: 730,
        name: 'Counter-Strike 2',
        playtime_forever: 120,
        rtime_last_played: oneDayAgo
      },
      { appid: 999, name: 'Already Owned Game', playtime_forever: 60 },
      { appid: 111, name: 'Obscure Unmatched Game', playtime_forever: 30 }
    ])
    vi.spyOn(IGDBService, 'getGamesBySteamAppIds').mockResolvedValue([
      { appId: 440, game: { id: 1, name: 'Team Fortress 2' } },
      { appId: 730, game: { id: 2, name: 'Counter-Strike 2' } },
      { appId: 999, game: { id: 999, name: 'Already Owned Game' } }
    ] as never)
    vi.spyOn(SteamApiService, 'getPlayerAchievements').mockResolvedValue(null)
    vi.spyOn(
      SteamApiService,
      'getGlobalAchievementPercentages'
    ).mockResolvedValue(null)

    const service = new SteamService(
      userRepository,
      gameCacheService,
      platformServiceFor(userRepository)
    )

    const result = await service.runImport('user-1')

    const library = {
      imported: 2,
      updated: 1,
      skipped: 0,
      notFound: ['Obscure Unmatched Game']
    }
    expect(result).toEqual({
      library,
      wishlist: { imported: 0, updated: 0, skipped: 0, notFound: [] },
      accounts: [{ displayName: 'Gamer', library }]
    })
    expect(userRepository.addGameToUserLibrary).toHaveBeenCalledWith({
      igdbId: 1,
      userId: 'user-1',
      statusIds: 4,
      endless: false
    })
    expect(userRepository.addGameToUserLibrary).toHaveBeenCalledWith({
      igdbId: 2,
      userId: 'user-1',
      statusIds: 3,
      endless: false
    })
    expect(lastPlatformRepository.savePlatform).toHaveBeenCalledWith(
      'ug-2',
      'STEAM',
      'PC',
      expect.objectContaining({ hoursPlayed: 2 }),
      { accountId: 'steam-acc-1', hours: 2 }
    )
  })

  it('puts games with playtime but not played in the last 14 days in BACKLOG, not PLAYING', async () => {
    const userRepository = fakeUserRepository({
      findUserById: vi.fn().mockResolvedValue({ id: 'user-1' }),
      findUserGame: vi.fn().mockResolvedValue(null),
      addGameToUserLibrary: vi.fn().mockResolvedValue({ igdbId: 1 }),
      createUserGameStats: vi.fn().mockResolvedValue({ completions: 1 }),
      recordLastPlayed: vi.fn().mockResolvedValue(undefined),
      upsertUserGameHours: vi.fn().mockResolvedValue({ hoursPlayed: 1 })
    })
    const oneYearAgo = Math.floor(Date.now() / 1000) - 365 * 24 * 60 * 60

    vi.spyOn(SteamApiService, 'getOwnedGames').mockResolvedValue([
      {
        appid: 730,
        name: 'Counter-Strike 2',
        playtime_forever: 500,
        rtime_last_played: oneYearAgo
      }
    ])
    vi.spyOn(IGDBService, 'getGamesBySteamAppIds').mockResolvedValue([
      { appId: 730, game: { id: 2, name: 'Counter-Strike 2' } }
    ] as never)
    vi.spyOn(SteamApiService, 'getPlayerAchievements').mockResolvedValue(null)
    vi.spyOn(
      SteamApiService,
      'getGlobalAchievementPercentages'
    ).mockResolvedValue(null)

    const service = new SteamService(
      userRepository,
      fakeGameCacheService(),
      platformServiceFor(userRepository)
    )

    await service.runImport('user-1')

    expect(userRepository.addGameToUserLibrary).toHaveBeenCalledWith({
      igdbId: 2,
      userId: 'user-1',
      statusIds: 4,
      endless: false
    })
  })

  it.each([
    [
      '90% of the achievements and opened today, so the game stays in progress',
      18,
      0,
      3
    ],
    [
      '90% of the achievements and not opened for 30 days, so the game is marked as played',
      18,
      30,
      1
    ],
    [
      'every achievement is earned, so the game is marked as played even if opened today',
      20,
      0,
      1
    ]
  ])(
    'for a new game, %s',
    async (_label, achieved, daysSinceLastPlayed, expectedStatusId) => {
      const userRepository = fakeUserRepository({
        findUserById: vi.fn().mockResolvedValue({ id: 'user-1' }),
        findUserGame: vi.fn().mockResolvedValue(null),
        addGameToUserLibrary: vi.fn().mockResolvedValue({ igdbId: 1 }),
        createUserGameStats: vi.fn().mockResolvedValue({ completions: 1 }),
        recordLastPlayed: vi.fn().mockResolvedValue(undefined),
        upsertUserGameHours: vi.fn().mockResolvedValue({ hoursPlayed: 1 })
      })

      vi.spyOn(SteamApiService, 'getOwnedGames').mockResolvedValue([
        {
          appid: 730,
          name: 'Counter-Strike 2',
          playtime_forever: 500,
          rtime_last_played:
            Math.floor(Date.now() / 1000) - daysSinceLastPlayed * 86400
        }
      ])
      vi.spyOn(IGDBService, 'getGamesBySteamAppIds').mockResolvedValue([
        { appId: 730, game: { id: 2, name: 'Counter-Strike 2' } }
      ] as never)
      vi.spyOn(SteamApiService, 'getPlayerAchievements').mockResolvedValue({
        achieved,
        total: 20,
        achievedApiNames: [],
        unlockTimesByName: new Map()
      })
      vi.spyOn(
        SteamApiService,
        'getGlobalAchievementPercentages'
      ).mockResolvedValue(null)

      const service = new SteamService(
        userRepository,
        fakeGameCacheService(),
        platformServiceFor(userRepository)
      )

      await service.runImport('user-1')

      expect(userRepository.addGameToUserLibrary).toHaveBeenCalledWith({
        igdbId: 2,
        userId: 'user-1',
        statusIds: expectedStatusId,
        endless: false,
        completedAt: expectedStatusId === 1 ? expect.any(Date) : undefined
      })
    }
  )

  describe('completion suggestions', () => {
    function arrange(
      recorder: { record: ReturnType<typeof vi.fn> },
      progress = { achieved: 7, total: 45, minutes: 2030, normallyHours: 33.14 }
    ) {
      const userRepository = fakeUserRepository({
        findUserById: vi.fn().mockResolvedValue({ id: 'user-1' }),
        findUserGame: vi
          .fn()
          .mockResolvedValue({ igdbId: 26472, UserGamesStatus: { id: 3 } })
      })
      vi.spyOn(SteamApiService, 'getOwnedGames').mockResolvedValue([
        {
          appid: 632470,
          name: 'Disco Elysium',
          playtime_forever: progress.minutes,
          rtime_last_played: Math.floor(Date.now() / 1000)
        }
      ])
      vi.spyOn(IGDBService, 'getGamesBySteamAppIds').mockResolvedValue([
        {
          appId: 632470,
          game: {
            id: 26472,
            name: 'Disco Elysium',
            game_modes: [{ name: 'Single player' }]
          }
        }
      ] as never)
      vi.spyOn(IGDBService, 'getTimeToBeatByGameIds').mockResolvedValue(
        new Map([[26472, progress.normallyHours * 3600]])
      )
      vi.spyOn(SteamApiService, 'getPlayerAchievements').mockResolvedValue({
        achieved: progress.achieved,
        total: progress.total,
        achievedApiNames: [],
        unlockTimesByName: new Map()
      })
      vi.spyOn(
        SteamApiService,
        'getGlobalAchievementPercentages'
      ).mockResolvedValue(null)
      vi.spyOn(
        SteamApiService,
        'getUnlockedAchievementTexts'
      ).mockResolvedValue(null)
      return new SteamService(
        userRepository,
        fakeGameCacheService(),
        platformServiceFor(userRepository),
        recorder as never
      )
    }

    it('records a suggestion for a game past its time to beat and counts it in the result', async () => {
      const recorder = { record: vi.fn().mockResolvedValue(true) }

      const result = await arrange(recorder).runImport('user-1')

      expect(recorder.record).toHaveBeenCalledWith(
        'user-1',
        26472,
        'STEAM',
        {
          hoursPlayed: 33.83,
          normallyHours: 33.1,
          achieved: 7,
          total: 45,
          signals: ['playtime']
        },
        false
      )
      expect(result.library.suggestions).toBe(1)
    })

    it('routes a share of the achievements alone to a suggestion instead of marking the game as played (Replaced-shaped)', async () => {
      const recorder = { record: vi.fn().mockResolvedValue(true) }

      const result = await arrange(recorder, {
        achieved: 15,
        total: 34,
        minutes: 572,
        normallyHours: 13
      }).runImport('user-1')

      expect(recorder.record).toHaveBeenCalledWith(
        'user-1',
        26472,
        'STEAM',
        expect.objectContaining({
          achieved: 15,
          total: 34,
          signals: ['heuristic']
        }),
        false
      )
      expect(result.library.suggestions).toBe(1)
    })

    it('does not count a suggestion the service ignored', async () => {
      const recorder = { record: vi.fn().mockResolvedValue(false) }

      const result = await arrange(recorder).runImport('user-1')

      expect(recorder.record).toHaveBeenCalledTimes(1)
      expect(result.library.suggestions).toBeUndefined()
    })

    it('finishes the import when recording a suggestion fails', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const recorder = {
        record: vi.fn().mockRejectedValue(new Error('db down'))
      }

      const result = await arrange(recorder).runImport('user-1')

      expect(result.library.updated).toBe(1)
      expect(result.library.suggestions).toBeUndefined()
    })

    it('updates the PC row of a game that also has a Steam Deck row instead of skipping it', async () => {
      const recorder = { record: vi.fn().mockResolvedValue(true) }
      const service = arrange(recorder)
      const row = (console: string) => ({
        platform: 'STEAM',
        console,
        hoursPlayed: null,
        completions: 0,
        completedAt: null
      })
      lastPlatformRepository.findUserGameWithPlatforms.mockResolvedValue({
        id: 'ug-1',
        userGamesStatusId: 3,
        endless: false,
        completedAt: null,
        UserGameStats: null,
        platforms: [row('PC'), row('STEAM_DECK')]
      })

      const result = await service.runImport('user-1')

      expect(result.library.skipped).toBe(0)
      expect(lastPlatformRepository.savePlatform).toHaveBeenCalledWith(
        'ug-1',
        'STEAM',
        'PC',
        expect.anything(),
        expect.objectContaining({ accountId: 'steam-acc-1' })
      )
    })
  })

  it.each([
    ['18 of 20 achievements is only the heuristic', 18, 3],
    ['every achievement is confirmed', 20, 1]
  ])(
    'for a game already in the library, %s',
    async (_label, achieved, expectedStatusId) => {
      const updateGameStatus = vi.fn().mockResolvedValue(null)
      const userRepository = fakeUserRepository({
        findUserById: vi.fn().mockResolvedValue({ id: 'user-1' }),
        findUserGame: vi
          .fn()
          .mockResolvedValue({ igdbId: 2, UserGamesStatus: { id: 2 } }),
        updateGameStatus
      })

      vi.spyOn(SteamApiService, 'getOwnedGames').mockResolvedValue([
        {
          appid: 730,
          name: 'Counter-Strike 2',
          playtime_forever: 500,
          rtime_last_played: Math.floor(Date.now() / 1000)
        }
      ])
      vi.spyOn(IGDBService, 'getGamesBySteamAppIds').mockResolvedValue([
        { appId: 730, game: { id: 2, name: 'Counter-Strike 2' } }
      ] as never)
      vi.spyOn(SteamApiService, 'getPlayerAchievements').mockResolvedValue({
        achieved,
        total: 20,
        achievedApiNames: [],
        unlockTimesByName: new Map()
      })
      vi.spyOn(
        SteamApiService,
        'getGlobalAchievementPercentages'
      ).mockResolvedValue(null)

      const service = new SteamService(
        userRepository,
        fakeGameCacheService(),
        platformServiceFor(userRepository)
      )

      await service.runImport('user-1')

      expect(updateGameStatus).toHaveBeenCalledTimes(1)
      expect(updateGameStatus).toHaveBeenCalledWith(
        2,
        'user-1',
        expectedStatusId
      )
      expect(lastPlatformRepository.savePlatform).toHaveBeenCalledWith(
        'ug-2',
        'STEAM',
        'PC',
        expect.objectContaining({
          completions: expectedStatusId === 1 ? 1 : 0
        }),
        expect.objectContaining({ accountId: 'steam-acc-1' })
      )
    }
  )

  it('does not upgrade an existing game on a trivially small achievement set', async () => {
    const updateGameStatus = vi.fn().mockResolvedValue(null)
    const userRepository = fakeUserRepository({
      findUserById: vi.fn().mockResolvedValue({ id: 'user-1' }),
      findUserGame: vi
        .fn()
        .mockResolvedValue({ igdbId: 2, UserGamesStatus: { id: 2 } }),
      updateGameStatus
    })

    vi.spyOn(SteamApiService, 'getOwnedGames').mockResolvedValue([
      {
        appid: 730,
        name: 'Counter-Strike 2',
        playtime_forever: 500,
        rtime_last_played: Math.floor(Date.now() / 1000)
      }
    ])
    vi.spyOn(IGDBService, 'getGamesBySteamAppIds').mockResolvedValue([
      { appId: 730, game: { id: 2, name: 'Counter-Strike 2' } }
    ] as never)
    vi.spyOn(SteamApiService, 'getPlayerAchievements').mockResolvedValue({
      achieved: 1,
      total: 1,
      achievedApiNames: [],
      unlockTimesByName: new Map()
    })
    vi.spyOn(
      SteamApiService,
      'getGlobalAchievementPercentages'
    ).mockResolvedValue(null)

    const service = new SteamService(
      userRepository,
      fakeGameCacheService(),
      platformServiceFor(userRepository)
    )

    await service.runImport('user-1')

    expect(updateGameStatus).toHaveBeenCalledWith(2, 'user-1', 3)
  })

  it('does not treat a trivially small achievement set as a completion signal', async () => {
    const userRepository = fakeUserRepository({
      findUserById: vi.fn().mockResolvedValue({ id: 'user-1' }),
      findUserGame: vi.fn().mockResolvedValue(null),
      addGameToUserLibrary: vi.fn().mockResolvedValue({ igdbId: 1 }),
      createUserGameStats: vi.fn().mockResolvedValue({ completions: 1 }),
      recordLastPlayed: vi.fn().mockResolvedValue(undefined),
      upsertUserGameHours: vi.fn().mockResolvedValue({ hoursPlayed: 1 })
    })

    vi.spyOn(SteamApiService, 'getOwnedGames').mockResolvedValue([
      {
        appid: 730,
        name: 'Counter-Strike 2',
        playtime_forever: 500,
        rtime_last_played: Math.floor(Date.now() / 1000)
      }
    ])
    vi.spyOn(IGDBService, 'getGamesBySteamAppIds').mockResolvedValue([
      { appId: 730, game: { id: 2, name: 'Counter-Strike 2' } }
    ] as never)
    vi.spyOn(SteamApiService, 'getPlayerAchievements').mockResolvedValue({
      achieved: 1,
      total: 1,
      achievedApiNames: [],
      unlockTimesByName: new Map()
    })
    vi.spyOn(
      SteamApiService,
      'getGlobalAchievementPercentages'
    ).mockResolvedValue(null)

    const service = new SteamService(
      userRepository,
      fakeGameCacheService(),
      platformServiceFor(userRepository)
    )

    await service.runImport('user-1')

    expect(userRepository.addGameToUserLibrary).toHaveBeenCalledWith({
      igdbId: 2,
      userId: 'user-1',
      statusIds: 3,
      endless: false
    })
  })

  it('regression: a currency achievement that says "Credits" does not read as the end credits (Warframe)', async () => {
    const addGame = await importSingleGame({
      playtimeMinutes: 6 * 60,
      achieved: 13,
      total: 193,
      achievedApiNames: ['ACHIEVEMENT_31'],
      schema: new Map([['ACHIEVEMENT_31', 'Earn 1,000 Credits.']])
    })

    expect(addGame).toHaveBeenCalledWith(
      expect.objectContaining({ igdbId: 7, statusIds: 4 })
    )
  })

  it('regression: one rare achievement among very few unlocked does not read as completion (CROWZ)', async () => {
    const addGame = await importSingleGame({
      playtimeMinutes: 71 * 60,
      achieved: 1,
      total: 14,
      achievedApiNames: ['NEW_ACHIEVEMENT_20_14'],
      globalPercentages: new Map([['NEW_ACHIEVEMENT_20_14', 0.4]])
    })

    expect(addGame).toHaveBeenCalledWith(
      expect.objectContaining({ igdbId: 7, statusIds: 4 })
    )
  })

  it('still reads a rare achievement as completion once enough achievements are unlocked', async () => {
    const addGame = await importSingleGame({
      playtimeMinutes: 20 * 60,
      achieved: 5,
      total: 14,
      achievedApiNames: ['A1', 'A2', 'A3', 'A4', 'RARE'],
      globalPercentages: new Map([['RARE', 0.4]])
    })

    expect(addGame).toHaveBeenCalledWith(
      expect.objectContaining({ igdbId: 7, statusIds: 1 })
    )
  })

  it('still reads the real end credits as completion', async () => {
    const addGame = await importSingleGame({
      playtimeMinutes: 6 * 60,
      achieved: 13,
      total: 193,
      achievedApiNames: ['END'],
      schema: new Map([['END', 'Watch the credits roll']])
    })

    expect(addGame).toHaveBeenCalledWith(
      expect.objectContaining({ igdbId: 7, statusIds: 1 })
    )
  })

  it('marks a game as PLAYED via a rare achievement even when the overall ratio is low', async () => {
    const userRepository = fakeUserRepository({
      findUserById: vi.fn().mockResolvedValue({ id: 'user-1' }),
      findUserGame: vi.fn().mockResolvedValue(null),
      addGameToUserLibrary: vi.fn().mockResolvedValue({ igdbId: 1 }),
      createUserGameStats: vi.fn().mockResolvedValue({ completions: 1 }),
      recordLastPlayed: vi.fn().mockResolvedValue(undefined),
      upsertUserGameHours: vi.fn().mockResolvedValue({ hoursPlayed: 1 })
    })

    vi.spyOn(SteamApiService, 'getOwnedGames').mockResolvedValue([
      {
        appid: 730,
        name: 'Counter-Strike 2',
        playtime_forever: 500,
        rtime_last_played: Math.floor(Date.now() / 1000)
      }
    ])
    vi.spyOn(IGDBService, 'getGamesBySteamAppIds').mockResolvedValue([
      { appId: 730, game: { id: 2, name: 'Counter-Strike 2' } }
    ] as never)
    vi.spyOn(SteamApiService, 'getPlayerAchievements').mockResolvedValue({
      achieved: 10,
      total: 100,
      achievedApiNames: ['ACH_FIRST_STEPS', 'ACH_BEAT_THE_GAME'],
      unlockTimesByName: new Map()
    })
    vi.spyOn(
      SteamApiService,
      'getGlobalAchievementPercentages'
    ).mockResolvedValue(
      new Map([
        ['ACH_FIRST_STEPS', 80],
        ['ACH_BEAT_THE_GAME', 3]
      ])
    )

    const service = new SteamService(
      userRepository,
      fakeGameCacheService(),
      platformServiceFor(userRepository)
    )

    await service.runImport('user-1')

    expect(userRepository.addGameToUserLibrary).toHaveBeenCalledWith({
      igdbId: 2,
      userId: 'user-1',
      statusIds: 1,
      endless: false,
      completedAt: expect.any(Date)
    })
  })

  it('only checks for a full set of achievements, never the weak signals, on an endless game with no single-player mode', async () => {
    const userRepository = fakeUserRepository({
      findUserById: vi.fn().mockResolvedValue({ id: 'user-1' }),
      findUserGame: vi.fn().mockResolvedValue(null),
      addGameToUserLibrary: vi.fn().mockResolvedValue({ igdbId: 1 }),
      createUserGameStats: vi.fn().mockResolvedValue({ completions: 1 }),
      recordLastPlayed: vi.fn().mockResolvedValue(undefined),
      upsertUserGameHours: vi.fn().mockResolvedValue({ hoursPlayed: 1 })
    })

    vi.spyOn(SteamApiService, 'getOwnedGames').mockResolvedValue([
      {
        appid: 1849110,
        name: 'EA Sports FC 26',
        playtime_forever: 500,
        rtime_last_played: Math.floor(Date.now() / 1000)
      }
    ])
    vi.spyOn(IGDBService, 'getGamesBySteamAppIds').mockResolvedValue([
      {
        appId: 1849110,
        game: {
          id: 2,
          name: 'EA Sports FC 26',
          game_modes: [{ name: 'Multiplayer' }]
        }
      }
    ] as never)
    const getPlayerAchievements = vi
      .spyOn(SteamApiService, 'getPlayerAchievements')
      .mockResolvedValue({
        achieved: 40,
        total: 50,
        achievedApiNames: ['ACH_1'],
        unlockTimesByName: new Map()
      })
    const getGlobalAchievementPercentages = vi.spyOn(
      SteamApiService,
      'getGlobalAchievementPercentages'
    )

    const service = new SteamService(
      userRepository,
      fakeGameCacheService(),
      platformServiceFor(userRepository)
    )

    await service.runImport('user-1')

    expect(getPlayerAchievements).toHaveBeenCalledTimes(1)
    expect(getGlobalAchievementPercentages).not.toHaveBeenCalled()

    expect(userRepository.addGameToUserLibrary).toHaveBeenCalledWith({
      igdbId: 2,
      userId: 'user-1',
      statusIds: 3,
      endless: true
    })
  })

  it('still trusts achievements for a single-player game that also has co-op/multiplayer (Dark Souls-shaped)', async () => {
    const userRepository = fakeUserRepository({
      findUserById: vi.fn().mockResolvedValue({ id: 'user-1' }),
      findUserGame: vi.fn().mockResolvedValue(null),
      addGameToUserLibrary: vi.fn().mockResolvedValue({ igdbId: 1 }),
      createUserGameStats: vi.fn().mockResolvedValue({ completions: 1 }),
      recordLastPlayed: vi.fn().mockResolvedValue(undefined),
      upsertUserGameHours: vi.fn().mockResolvedValue({ hoursPlayed: 1 })
    })

    vi.spyOn(SteamApiService, 'getOwnedGames').mockResolvedValue([
      {
        appid: 374320,
        name: 'DARK SOULS III',
        playtime_forever: 500,
        rtime_last_played: Math.floor(Date.now() / 1000)
      }
    ])
    vi.spyOn(IGDBService, 'getGamesBySteamAppIds').mockResolvedValue([
      {
        appId: 374320,
        game: {
          id: 2,
          name: 'Dark Souls III',
          game_modes: [
            { name: 'Single player' },
            { name: 'Multiplayer' },
            { name: 'Co-operative' }
          ]
        }
      }
    ] as never)
    vi.spyOn(SteamApiService, 'getPlayerAchievements').mockResolvedValue({
      achieved: 41,
      total: 41,
      achievedApiNames: [],
      unlockTimesByName: new Map()
    })
    vi.spyOn(
      SteamApiService,
      'getGlobalAchievementPercentages'
    ).mockResolvedValue(null)

    const service = new SteamService(
      userRepository,
      fakeGameCacheService(),
      platformServiceFor(userRepository)
    )

    await service.runImport('user-1')

    expect(userRepository.addGameToUserLibrary).toHaveBeenCalledWith({
      igdbId: 2,
      userId: 'user-1',
      statusIds: 1,
      endless: false,
      completedAt: expect.any(Date)
    })
  })

  it('regression: an ending achievement reads as completion even when it is not rare (Dark Souls: Remastered)', async () => {
    const userRepository = fakeUserRepository({
      findUserById: vi.fn().mockResolvedValue({ id: 'user-1' }),
      findUserGame: vi.fn().mockResolvedValue(null),
      addGameToUserLibrary: vi.fn().mockResolvedValue({ igdbId: 1 }),
      createUserGameStats: vi.fn().mockResolvedValue({ completions: 1 }),
      recordLastPlayed: vi.fn().mockResolvedValue(undefined),
      upsertUserGameHours: vi.fn().mockResolvedValue({ hoursPlayed: 1 })
    })

    vi.spyOn(SteamApiService, 'getOwnedGames').mockResolvedValue([
      {
        appid: 570940,
        name: 'DARK SOULS: REMASTERED',
        playtime_forever: 500,
        rtime_last_played: Math.floor(Date.now() / 1000)
      }
    ])
    vi.spyOn(IGDBService, 'getGamesBySteamAppIds').mockResolvedValue([
      {
        appId: 570940,
        game: {
          id: 2,
          name: 'Dark Souls: Remastered',
          game_modes: [
            { name: 'Single player' },
            { name: 'Multiplayer' },
            { name: 'Co-operative' }
          ]
        }
      }
    ] as never)
    vi.spyOn(SteamApiService, 'getPlayerAchievements').mockResolvedValue({
      achieved: 19,
      total: 41,
      achievedApiNames: ['ACHIEVEMENT_FRPG_ACHIEVEMENTS_01'],
      unlockTimesByName: new Map()
    })
    vi.spyOn(
      SteamApiService,
      'getGlobalAchievementPercentages'
    ).mockResolvedValue(new Map([['ACHIEVEMENT_FRPG_ACHIEVEMENTS_01', 31.2]]))
    vi.spyOn(SteamApiService, 'getAchievementSchema').mockResolvedValue(
      new Map([
        ['ACHIEVEMENT_FRPG_ACHIEVEMENTS_01', 'Reach "To Link the Fire" ending.']
      ])
    )

    const service = new SteamService(
      userRepository,
      fakeGameCacheService(),
      platformServiceFor(userRepository)
    )

    await service.runImport('user-1')

    expect(userRepository.addGameToUserLibrary).toHaveBeenCalledWith({
      igdbId: 2,
      userId: 'user-1',
      statusIds: 1,
      endless: false,
      completedAt: expect.any(Date)
    })
  })

  it('uses the completion-keyword achievement unlocktime as completedAt, not the latest unlock', async () => {
    const userRepository = fakeUserRepository({
      findUserById: vi.fn().mockResolvedValue({ id: 'user-1' }),
      findUserGame: vi.fn().mockResolvedValue(null),
      addGameToUserLibrary: vi.fn().mockResolvedValue({ igdbId: 1 }),
      createUserGameStats: vi.fn().mockResolvedValue({ completions: 1 }),
      recordLastPlayed: vi.fn().mockResolvedValue(undefined),
      upsertUserGameHours: vi.fn().mockResolvedValue({ hoursPlayed: 1 })
    })

    vi.spyOn(SteamApiService, 'getOwnedGames').mockResolvedValue([
      {
        appid: 570940,
        name: 'DARK SOULS: REMASTERED',
        playtime_forever: 500,
        rtime_last_played: Math.floor(Date.now() / 1000)
      }
    ])
    vi.spyOn(IGDBService, 'getGamesBySteamAppIds').mockResolvedValue([
      {
        appId: 570940,
        game: {
          id: 2,
          name: 'Dark Souls: Remastered',
          game_modes: [{ name: 'Single player' }]
        }
      }
    ] as never)

    const endingUnlockTime = 1_700_000_000
    const laterGrindUnlockTime = 1_705_000_000

    vi.spyOn(SteamApiService, 'getPlayerAchievements').mockResolvedValue({
      achieved: 2,
      total: 41,
      achievedApiNames: [
        'ACHIEVEMENT_FRPG_ACHIEVEMENTS_01',
        'ACH_POST_ENDING_GRIND'
      ],
      unlockTimesByName: new Map([
        ['ACHIEVEMENT_FRPG_ACHIEVEMENTS_01', endingUnlockTime],
        ['ACH_POST_ENDING_GRIND', laterGrindUnlockTime]
      ])
    })
    vi.spyOn(
      SteamApiService,
      'getGlobalAchievementPercentages'
    ).mockResolvedValue(new Map([['ACHIEVEMENT_FRPG_ACHIEVEMENTS_01', 31.2]]))
    vi.spyOn(SteamApiService, 'getAchievementSchema').mockResolvedValue(
      new Map([
        [
          'ACHIEVEMENT_FRPG_ACHIEVEMENTS_01',
          'Reach "To Link the Fire" ending.'
        ],
        ['ACH_POST_ENDING_GRIND', 'Some unrelated grind achievement.']
      ])
    )

    const service = new SteamService(
      userRepository,
      fakeGameCacheService(),
      platformServiceFor(userRepository)
    )

    await service.runImport('user-1')

    expect(userRepository.addGameToUserLibrary).toHaveBeenCalledWith({
      igdbId: 2,
      userId: 'user-1',
      statusIds: 1,
      endless: false,
      completedAt: new Date(endingUnlockTime * 1000)
    })
  })

  it('falls back to the latest unlock time when every achievement is earned but none reads as the ending', async () => {
    const userRepository = fakeUserRepository({
      findUserById: vi.fn().mockResolvedValue({ id: 'user-1' }),
      findUserGame: vi.fn().mockResolvedValue(null),
      addGameToUserLibrary: vi.fn().mockResolvedValue({ igdbId: 1 }),
      createUserGameStats: vi.fn().mockResolvedValue({ completions: 1 }),
      recordLastPlayed: vi.fn().mockResolvedValue(undefined),
      upsertUserGameHours: vi.fn().mockResolvedValue({ hoursPlayed: 1 })
    })

    vi.spyOn(SteamApiService, 'getOwnedGames').mockResolvedValue([
      {
        appid: 1,
        name: 'Some Game',
        playtime_forever: 500,
        rtime_last_played: Math.floor(Date.now() / 1000)
      }
    ])
    vi.spyOn(IGDBService, 'getGamesBySteamAppIds').mockResolvedValue([
      {
        appId: 1,
        game: {
          id: 2,
          name: 'Some Game',
          game_modes: [{ name: 'Single player' }]
        }
      }
    ] as never)

    const earlierUnlockTime = 1_700_000_000
    const latestUnlockTime = 1_701_000_000

    vi.spyOn(SteamApiService, 'getPlayerAchievements').mockResolvedValue({
      achieved: 10,
      total: 10,
      achievedApiNames: ['ACH_1', 'ACH_2'],
      unlockTimesByName: new Map([
        ['ACH_1', earlierUnlockTime],
        ['ACH_2', latestUnlockTime]
      ])
    })
    vi.spyOn(
      SteamApiService,
      'getGlobalAchievementPercentages'
    ).mockResolvedValue(
      new Map([
        ['ACH_1', 40],
        ['ACH_2', 35]
      ])
    )
    vi.spyOn(SteamApiService, 'getAchievementSchema').mockResolvedValue(
      new Map([
        ['ACH_1', 'Did a normal thing.'],
        ['ACH_2', 'Did another normal thing.']
      ])
    )

    const service = new SteamService(
      userRepository,
      fakeGameCacheService(),
      platformServiceFor(userRepository)
    )

    await service.runImport('user-1')

    expect(userRepository.addGameToUserLibrary).toHaveBeenCalledWith({
      igdbId: 2,
      userId: 'user-1',
      statusIds: 1,
      endless: false,
      completedAt: new Date(latestUnlockTime * 1000)
    })
  })

  it('regression: a hard-but-optional achievement in the 8-15% range does not read as completion (Necroking)', async () => {
    const userRepository = fakeUserRepository({
      findUserById: vi.fn().mockResolvedValue({ id: 'user-1' }),
      findUserGame: vi.fn().mockResolvedValue(null),
      addGameToUserLibrary: vi.fn().mockResolvedValue({ igdbId: 1 }),
      createUserGameStats: vi.fn().mockResolvedValue({ completions: 1 }),
      recordLastPlayed: vi.fn().mockResolvedValue(undefined),
      upsertUserGameHours: vi.fn().mockResolvedValue({ hoursPlayed: 1 })
    })

    vi.spyOn(SteamApiService, 'getOwnedGames').mockResolvedValue([
      {
        appid: 2852980,
        name: 'Necroking',
        playtime_forever: 500,
        rtime_last_played: Math.floor(Date.now() / 1000) - 30 * 24 * 60 * 60
      }
    ])
    vi.spyOn(IGDBService, 'getGamesBySteamAppIds').mockResolvedValue([
      {
        appId: 2852980,
        game: {
          id: 2,
          name: 'Necroking',
          game_modes: [{ name: 'Single player' }]
        }
      }
    ] as never)
    vi.spyOn(SteamApiService, 'getPlayerAchievements').mockResolvedValue({
      achieved: 13,
      total: 38,
      achievedApiNames: [
        'Limit_of_Possibilities',
        'Elite_Squad',
        'Uncontrollable_Rage'
      ],
      unlockTimesByName: new Map()
    })
    vi.spyOn(
      SteamApiService,
      'getGlobalAchievementPercentages'
    ).mockResolvedValue(
      new Map([
        ['Limit_of_Possibilities', 69.4],
        ['Elite_Squad', 12.3],
        ['Uncontrollable_Rage', 8.1],
        ['Supreme_Ruler', 2.7]
      ])
    )

    const service = new SteamService(
      userRepository,
      fakeGameCacheService(),
      platformServiceFor(userRepository)
    )

    await service.runImport('user-1')

    expect(userRepository.addGameToUserLibrary).toHaveBeenCalledWith({
      igdbId: 2,
      userId: 'user-1',
      statusIds: 4,
      endless: false
    })
  })

  it('regression: a rare achievement in a sprawling completionist list does not read as completion (Tower Unite)', async () => {
    const userRepository = fakeUserRepository({
      findUserById: vi.fn().mockResolvedValue({ id: 'user-1' }),
      findUserGame: vi.fn().mockResolvedValue(null),
      addGameToUserLibrary: vi.fn().mockResolvedValue({ igdbId: 1 }),
      createUserGameStats: vi.fn().mockResolvedValue({ completions: 1 }),
      recordLastPlayed: vi.fn().mockResolvedValue(undefined),
      upsertUserGameHours: vi.fn().mockResolvedValue({ hoursPlayed: 1 })
    })

    vi.spyOn(SteamApiService, 'getOwnedGames').mockResolvedValue([
      {
        appid: 394690,
        name: 'Tower Unite',
        playtime_forever: 500,
        rtime_last_played: Math.floor(Date.now() / 1000) - 30 * 24 * 60 * 60
      }
    ])
    vi.spyOn(IGDBService, 'getGamesBySteamAppIds').mockResolvedValue([
      {
        appId: 394690,
        game: {
          id: 2,
          name: 'Tower Unite',
          game_modes: [
            { name: 'Single player' },
            { name: 'Multiplayer' },
            { name: 'Co-operative' },
            { name: 'Massively Multiplayer Online (MMO)' }
          ]
        }
      }
    ] as never)
    vi.spyOn(SteamApiService, 'getPlayerAchievements').mockResolvedValue({
      achieved: 33,
      total: 651,
      achievedApiNames: ['ACH_GW_BR_AROUNDWORLD', 'ACH_GW_BR_MASTER'],
      unlockTimesByName: new Map()
    })
    vi.spyOn(
      SteamApiService,
      'getGlobalAchievementPercentages'
    ).mockResolvedValue(
      new Map([
        ['ACH_GW_BR_AROUNDWORLD', 3.4],
        ['ACH_GW_BR_MASTER', 16.2]
      ])
    )

    const service = new SteamService(
      userRepository,
      fakeGameCacheService(),
      platformServiceFor(userRepository)
    )

    await service.runImport('user-1')

    expect(userRepository.addGameToUserLibrary).toHaveBeenCalledWith({
      igdbId: 2,
      userId: 'user-1',
      statusIds: 4,
      endless: false
    })
  })

  it('imports wishlist items as WISHLIST status, separately from the library', async () => {
    const userRepository = fakeUserRepository({
      findUserById: vi.fn().mockResolvedValue({ id: 'user-1' }),
      findUserGame: vi.fn().mockResolvedValue(null),
      addGameToUserLibrary: vi.fn().mockResolvedValue({ igdbId: 1 }),
      createUserGameStats: vi.fn().mockResolvedValue({ completions: 1 }),
      recordLastPlayed: vi.fn().mockResolvedValue(undefined),
      upsertUserGameHours: vi.fn().mockResolvedValue({ hoursPlayed: 1 })
    })

    vi.spyOn(SteamApiService, 'getOwnedGames').mockResolvedValue([])
    vi.spyOn(SteamApiService, 'getWishlist').mockResolvedValue([
      { appid: 1091500 },
      { appid: 999999 }
    ])
    vi.spyOn(IGDBService, 'getGamesBySteamAppIds').mockResolvedValue([
      { appId: 1091500, game: { id: 3, name: 'Cyberpunk 2077' } }
    ] as never)

    const service = new SteamService(
      userRepository,
      fakeGameCacheService(),
      platformServiceFor(userRepository)
    )

    const result = await service.runImport('user-1')

    const library = { imported: 0, updated: 0, skipped: 0, notFound: [] }
    expect(result).toEqual({
      library,
      wishlist: {
        imported: 1,
        updated: 0,
        skipped: 0,
        notFound: ['App 999999']
      },
      accounts: [{ displayName: 'Gamer', library }]
    })
    expect(userRepository.addGameToUserLibrary).toHaveBeenCalledWith({
      igdbId: 3,
      userId: 'user-1',
      statusIds: 5,
      endless: false
    })
    expect(userRepository.createUserGameStats).toHaveBeenCalledWith(
      'user-1',
      expect.any(Number),
      0
    )
    expect(lastPlatformRepository.savePlatform).not.toHaveBeenCalled()
  })

  it('gives each wishlist game the date it was added on Steam, whatever order Steam sends', async () => {
    const userRepository = fakeUserRepository({
      findUserById: vi.fn().mockResolvedValue({ id: 'user-1' }),
      findUserGame: vi.fn().mockResolvedValue(null),
      addGameToUserLibrary: vi.fn().mockResolvedValue({ igdbId: 1 }),
      createUserGameStats: vi.fn().mockResolvedValue({ completions: 1 }),
      recordLastPlayed: vi.fn().mockResolvedValue(undefined),
      upsertUserGameHours: vi.fn().mockResolvedValue({ hoursPlayed: 1 })
    })

    vi.spyOn(SteamApiService, 'getOwnedGames').mockResolvedValue([])
    vi.spyOn(SteamApiService, 'getWishlist').mockResolvedValue([
      { appid: 100, dateAdded: 1_700_000_000 },
      { appid: 200 },
      { appid: 300, dateAdded: 1_790_000_000 }
    ])
    vi.spyOn(IGDBService, 'getGamesBySteamAppIds').mockResolvedValue([
      { appId: 100, game: { id: 11, name: 'Velho' } },
      { appId: 200, game: { id: 12, name: 'Sem data' } },
      { appId: 300, game: { id: 13, name: 'Novo' } }
    ] as never)

    const service = new SteamService(
      userRepository,
      fakeGameCacheService(),
      platformServiceFor(userRepository)
    )

    await service.runImport('user-1')

    const calls = vi.mocked(userRepository.addGameToUserLibrary).mock.calls
    const byGame = new Map(calls.map(([dto]) => [dto.igdbId, dto]))
    expect(byGame.get(11)?.createdAt).toEqual(new Date(1_700_000_000 * 1000))
    expect(byGame.get(13)?.createdAt).toEqual(new Date(1_790_000_000 * 1000))
    expect(byGame.get(12)).not.toHaveProperty('createdAt')
  })

  it('skips a wishlist item already present in the library under another status', async () => {
    const userRepository = fakeUserRepository({
      findUserById: vi.fn().mockResolvedValue({ id: 'user-1' }),
      findUserGame: vi
        .fn()
        .mockResolvedValue({ igdbId: 3, UserGamesStatus: { id: 3 } })
    })

    vi.spyOn(SteamApiService, 'getOwnedGames').mockResolvedValue([])
    vi.spyOn(SteamApiService, 'getWishlist').mockResolvedValue([
      { appid: 1091500 }
    ])
    vi.spyOn(IGDBService, 'getGamesBySteamAppIds').mockResolvedValue([
      { appId: 1091500, game: { id: 3, name: 'Cyberpunk 2077' } }
    ] as never)

    const service = new SteamService(
      userRepository,
      fakeGameCacheService(),
      platformServiceFor(userRepository)
    )

    const result = await service.runImport('user-1')

    expect(result.wishlist).toEqual({
      imported: 0,
      updated: 0,
      skipped: 1,
      notFound: []
    })
  })

  it.each([
    ['rate limited', 429, 503, /limite de consultas/],
    ['unavailable', 500, 502, /consultar a Steam agora/],
    ['rejecting the key', 403, 502, /consultar a Steam agora/],
    ['unreachable', undefined, 502, /consultar a Steam agora/]
  ])(
    'tells the user Steam is the problem, not the profile, when Steam is %s',
    async (_label, status, expectedCode, message) => {
      const userRepository = fakeUserRepository({
        findUserById: vi.fn().mockResolvedValue({ id: 'user-1' })
      })
      vi.spyOn(console, 'error').mockImplementation(() => {})
      vi.spyOn(SteamApiService, 'getOwnedGames').mockRejectedValue(
        new SteamApiError('down', status)
      )
      const service = new SteamService(
        userRepository,
        fakeGameCacheService(),
        platformServiceFor(userRepository)
      )

      const error = await service.runImport('user-1').catch(e => e)

      expect(error).toBeInstanceOf(ClientError)
      expect(error.statusCode).toBe(expectedCode)
      expect(error.message).toMatch(message)
      expect(console.error).toHaveBeenCalledWith(
        '[Steam] owned games failed',
        expect.objectContaining({ status })
      )
    }
  )

  it('still asks for a public profile when Steam answers without games', async () => {
    const userRepository = fakeUserRepository({
      findUserById: vi.fn().mockResolvedValue({ id: 'user-1' })
    })
    vi.spyOn(SteamApiService, 'getOwnedGames').mockResolvedValue(null)
    const service = new SteamService(
      userRepository,
      fakeGameCacheService(),
      platformServiceFor(userRepository)
    )

    const error = await service.runImport('user-1').catch(e => e)

    expect(error.statusCode).toBe(400)
    expect(error.message).toMatch(/perfil está público/)
  })

  it('throws when the Steam profile is private or invalid', async () => {
    const userRepository = fakeUserRepository({
      findUserById: vi.fn().mockResolvedValue({ id: 'user-1' })
    })
    vi.spyOn(SteamApiService, 'getOwnedGames').mockResolvedValue(null)
    const service = new SteamService(
      userRepository,
      fakeGameCacheService(),
      platformServiceFor(userRepository)
    )

    await expect(service.runImport('user-1')).rejects.toThrow(ClientError)
  })
})

describe('SteamService.runImport with several accounts', () => {
  const accounts = [
    { id: 'acc-1', externalId: '111', displayName: 'Main' },
    { id: 'acc-2', externalId: '222', displayName: 'Alt' }
  ]

  function build(
    overrides: Partial<UserRepository> = {},
    ownedBySteamId: Record<string, unknown> = {},
    wishlistBySteamId: Record<string, { appid: number }[]> = {}
  ) {
    const inLibrary = new Set<number>()
    const userRepository = fakeUserRepository({
      listAccounts: vi.fn().mockResolvedValue(accounts),
      findUserGame: vi
        .fn()
        .mockImplementation((igdbId: number) =>
          Promise.resolve(
            inLibrary.has(igdbId)
              ? { igdbId, UserGamesStatus: { id: 4 } }
              : null
          )
        ),
      addGameToUserLibrary: vi.fn().mockImplementation(async data => {
        inLibrary.add(data.igdbId)
        return { igdbId: data.igdbId }
      }),
      createUserGameStats: vi.fn().mockResolvedValue({ completions: 0 }),
      recordLastPlayed: vi.fn().mockResolvedValue(undefined),
      upsertUserGameHours: vi.fn().mockResolvedValue({ hoursPlayed: 1 }),
      ...overrides
    })
    vi.spyOn(SteamApiService, 'getOwnedGames').mockImplementation(
      async (steamId: string) => {
        const owned = ownedBySteamId[steamId]
        if (owned instanceof Error) throw owned
        return (owned ?? []) as never
      }
    )
    vi.spyOn(SteamApiService, 'getWishlist').mockImplementation(
      async (steamId: string) => wishlistBySteamId[steamId] ?? []
    )
    vi.spyOn(IGDBService, 'getGamesBySteamAppIds').mockImplementation(
      async (appIds: number[]) =>
        appIds
          .filter(appId => appId <= 2)
          .map(appId => ({
            appId,
            game: { id: appId * 10, name: `Game ${appId}` }
          })) as never
    )
    vi.spyOn(IGDBService, 'getTimeToBeatByGameIds').mockResolvedValue(new Map())
    vi.spyOn(SteamApiService, 'getPlayerAchievements').mockResolvedValue(null)
    vi.spyOn(
      SteamApiService,
      'getGlobalAchievementPercentages'
    ).mockResolvedValue(null)
    const service = new SteamService(
      userRepository,
      fakeGameCacheService(),
      platformServiceFor(userRepository)
    )
    return { service, userRepository }
  }

  it('imports each account with its own SteamID64 and account id, keeping hours per account', async () => {
    const { service } = build(
      {},
      {
        '111': [{ appid: 1, name: 'Game 1', playtime_forever: 120 }],
        '222': [
          { appid: 1, name: 'Game 1', playtime_forever: 60 },
          { appid: 2, name: 'Game 2', playtime_forever: 30 }
        ]
      }
    )

    const result = await service.runImport('user-1')

    expect(SteamApiService.getOwnedGames).toHaveBeenNthCalledWith(1, '111')
    expect(SteamApiService.getOwnedGames).toHaveBeenNthCalledWith(2, '222')
    const saved = lastPlatformRepository.savePlatform.mock.calls.map(
      ([, , , , accountHours]) => accountHours
    )
    expect(saved).toEqual([
      { accountId: 'acc-1', hours: 2 },
      { accountId: 'acc-2', hours: 1 },
      { accountId: 'acc-2', hours: 0.5 }
    ])
    expect(result.accounts.map(a => a.displayName)).toEqual(['Main', 'Alt'])
    expect(result.library.imported + result.library.updated).toBe(3)
  })

  it('reports an account that fails without undoing the one that worked', async () => {
    const { service } = build(
      {},
      {
        '111': [{ appid: 1, name: 'Game 1', playtime_forever: 120 }],
        '222': new SteamApiError('steam down', 500)
      }
    )
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    const result = await service.runImport('user-1')

    expect(result.accounts[0].library).toBeDefined()
    expect(result.accounts[1]).toEqual({
      displayName: 'Alt',
      error:
        'Não foi possível consultar a Steam agora. Tente novamente mais tarde.'
    })
    expect(result.library.imported).toBe(1)
  })

  it('fails the job when every account fails', async () => {
    const { service } = build(
      {},
      {
        '111': new SteamApiError('rate limited', 429),
        '222': new SteamApiError('steam down', 500)
      }
    )
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    await expect(service.runImport('user-1')).rejects.toMatchObject({
      statusCode: 503
    })
  })

  it('refreshes the persona name of each account before importing it', async () => {
    const { service, userRepository } = build()
    vi.spyOn(SteamApiService, 'getPersonaName').mockImplementation(
      async (steamId: string) => (steamId === '111' ? 'Main renamed' : 'Alt')
    )

    const result = await service.runImport('user-1')

    expect(userRepository.updateAccountName).toHaveBeenCalledTimes(1)
    expect(userRepository.updateAccountName).toHaveBeenCalledWith(
      'acc-1',
      'Main renamed'
    )
    expect(result.accounts.map(a => a.displayName)).toEqual([
      'Main renamed',
      'Alt'
    ])
  })

  it('imports the union of the wishlists once and never turns an owned game into a wish', async () => {
    const { service, userRepository } = build(
      {},
      { '111': [{ appid: 1, name: 'Game 1', playtime_forever: 120 }] },
      { '111': [{ appid: 2 }], '222': [{ appid: 1 }, { appid: 2 }] }
    )

    const result = await service.runImport('user-1')

    const wishes = (
      userRepository.addGameToUserLibrary as ReturnType<typeof vi.fn>
    ).mock.calls.filter(([data]) => data.statusIds === 5)
    expect(wishes).toHaveLength(1)
    expect(wishes[0][0]).toMatchObject({ igdbId: 20 })
    expect(result.wishlist).toMatchObject({ imported: 1, skipped: 1 })
  })
})

describe('SteamService.runImport: endless games that cannot infer a completion', () => {
  const LAST_UNLOCK = 1_762_628_157
  const MMO_MODES = [
    { id: 1, name: 'Single player' },
    { id: 2, name: 'Multiplayer' },
    { id: 3, name: 'Co-operative' },
    { id: 5, name: 'Massively Multiplayer Online (MMO)' }
  ]

  async function importOne({
    gameModes = MMO_MODES,
    genres = [{ name: 'Sport' }],
    achieved,
    total,
    existingStatusId
  }: {
    gameModes?: { id: number; name: string }[]
    genres?: { name: string }[]
    achieved: number
    total: number
    existingStatusId?: number
  }) {
    const updateGameStatus = vi.fn().mockResolvedValue(null)
    const userRepository = fakeUserRepository({
      findUserById: vi.fn().mockResolvedValue({ id: 'user-1' }),
      findUserGame: vi
        .fn()
        .mockResolvedValue(
          existingStatusId === undefined
            ? null
            : { UserGamesStatus: { id: existingStatusId } }
        ),
      updateGameStatus,
      addGameToUserLibrary: vi.fn().mockResolvedValue({ igdbId: 52826 }),
      createUserGameStats: vi.fn().mockResolvedValue({ completions: 0 }),
      recordLastPlayed: vi.fn().mockResolvedValue(undefined),
      upsertUserGameHours: vi.fn().mockResolvedValue({ hoursPlayed: 1 })
    })
    vi.spyOn(SteamApiService, 'getOwnedGames').mockResolvedValue([
      {
        appid: 3354750,
        name: 'skate.',
        playtime_forever: 7369,
        rtime_last_played: 0
      }
    ])
    vi.spyOn(IGDBService, 'getGamesBySteamAppIds').mockResolvedValue([
      {
        appId: 3354750,
        game: { id: 52826, name: 'skate.', genres, game_modes: gameModes }
      }
    ] as never)
    const names = Array.from({ length: total }, (_, i) => `ACH_${i}`)
    const achievements = vi
      .spyOn(SteamApiService, 'getPlayerAchievements')
      .mockResolvedValue({
        achieved,
        total,
        achievedApiNames: names.slice(0, achieved),
        unlockTimesByName: new Map(
          names
            .slice(0, achieved)
            .map((n, i) => [n, LAST_UNLOCK - (achieved - 1 - i) * 3600])
        )
      })
    const percentages = vi
      .spyOn(SteamApiService, 'getGlobalAchievementPercentages')
      .mockResolvedValue(null)
    const schema = vi
      .spyOn(SteamApiService, 'getAchievementSchema')
      .mockResolvedValue(null)
    const communityTexts = vi
      .spyOn(SteamApiService, 'getUnlockedAchievementTexts')
      .mockResolvedValue(null)
    vi.spyOn(IGDBService, 'getTimeToBeatByGameIds').mockResolvedValue(new Map())

    const service = new SteamService(
      userRepository,
      fakeGameCacheService(),
      platformServiceFor(userRepository)
    )
    await service.runImport('user-1')

    return {
      addGame: userRepository.addGameToUserLibrary as ReturnType<typeof vi.fn>,
      updateGameStatus,
      achievements,
      percentages,
      schema,
      communityTexts
    }
  }

  it('imports an MMO with every achievement unlocked as PLAYED with one completion and the last unlock date', async () => {
    const { addGame } = await importOne({ achieved: 21, total: 21 })

    expect(addGame).toHaveBeenCalledWith(
      expect.objectContaining({
        igdbId: 52826,
        statusIds: 1,
        endless: true,
        completedAt: new Date(LAST_UNLOCK * 1000)
      })
    )
    expect(lastPlatformRepository.savePlatform).toHaveBeenCalledWith(
      'ug-52826',
      'STEAM',
      'PC',
      expect.objectContaining({
        completions: 1,
        completedAt: new Date(LAST_UNLOCK * 1000)
      }),
      expect.objectContaining({ accountId: 'steam-acc-1' })
    )
  })

  it('fetches only the player achievements for it, not the schema, the global percentages or the community texts', async () => {
    const { achievements, percentages, schema, communityTexts } =
      await importOne({ achieved: 21, total: 21 })

    expect(achievements).toHaveBeenCalledTimes(1)
    expect(percentages).not.toHaveBeenCalled()
    expect(schema).not.toHaveBeenCalled()
    expect(communityTexts).not.toHaveBeenCalled()
  })

  it('keeps an MMO with achievements still locked out of PLAYED, with no completion', async () => {
    const { addGame } = await importOne({ achieved: 20, total: 21 })

    expect(addGame).toHaveBeenCalledWith(
      expect.objectContaining({ igdbId: 52826, statusIds: 4, endless: true })
    )
    expect(lastPlatformRepository.savePlatform).toHaveBeenCalledWith(
      'ug-52826',
      'STEAM',
      'PC',
      expect.objectContaining({ completions: 0, completedAt: null }),
      expect.objectContaining({ accountId: 'steam-acc-1' })
    )
  })

  it('does not promote a BACKLOG row whose Endless mark is off from the ratio or playtime of a game that can not infer a completion', async () => {
    const { updateGameStatus, addGame } = await importOne({
      achieved: 20,
      total: 21,
      existingStatusId: 4
    })

    expect(addGame).not.toHaveBeenCalled()
    expect(updateGameStatus).not.toHaveBeenCalledWith(52826, 'user-1', 1)
    expect(lastPlatformRepository.savePlatform).toHaveBeenCalledWith(
      'ug-52826',
      'STEAM',
      'PC',
      expect.objectContaining({ completions: 0, completedAt: null }),
      expect.objectContaining({ accountId: 'steam-acc-1' })
    )
  })

  it('still promotes a BACKLOG row to PLAYED when every achievement is unlocked, whatever the mark', async () => {
    const { updateGameStatus } = await importOne({
      achieved: 21,
      total: 21,
      existingStatusId: 4
    })

    expect(updateGameStatus).toHaveBeenCalledWith(52826, 'user-1', 1)
  })

  it('does not ask Steam for achievements of a game that can not infer a completion and is not endless', async () => {
    const { achievements, addGame } = await importOne({
      gameModes: [
        { id: 2, name: 'Multiplayer' },
        { id: 3, name: 'Co-operative' }
      ],
      genres: [{ name: 'Shooter' }],
      achieved: 21,
      total: 21
    })

    expect(achievements).not.toHaveBeenCalled()
    expect(addGame).toHaveBeenCalledWith(
      expect.objectContaining({ igdbId: 52826, statusIds: 4 })
    )
  })
})

describe('addFamilySharedGames', () => {
  const NOW = 1_800_000_000
  const owned = {
    appid: 1,
    name: 'Own',
    playtime_forever: 60,
    rtime_last_played: 5
  }

  it('adds a recently played game that the account does not own, as played just now', () => {
    const borrowed = { appid: 329050, name: 'DMC4 SE', playtime_forever: 894 }

    const result = addFamilySharedGames([owned], [borrowed], NOW)

    expect(result).toEqual([owned, { ...borrowed, rtime_last_played: NOW }])
  })

  it('keeps the owned data for a game that is on both lists', () => {
    const result = addFamilySharedGames(
      [owned],
      [{ appid: 1, name: 'Own', playtime_forever: 9999 }],
      NOW
    )

    expect(result).toEqual([owned])
  })

  it('returns the very same list when nothing is borrowed', () => {
    const list = [owned]

    expect(addFamilySharedGames(list, [], NOW)).toBe(list)
  })
})

describe('SteamService.runImport with family shared games', () => {
  beforeEach(() => {
    vi.spyOn(SteamApiService, 'getWishlist').mockResolvedValue([])
    vi.spyOn(IGDBService, 'getTimeToBeatByGameIds').mockResolvedValue(new Map())
    vi.spyOn(SteamApiService, 'getPlayerAchievements').mockResolvedValue({
      achieved: 4,
      total: 42,
      achievedApiNames: [],
      unlockTimesByName: new Map()
    })
    vi.spyOn(
      SteamApiService,
      'getGlobalAchievementPercentages'
    ).mockResolvedValue(null)
    vi.spyOn(IGDBService, 'getGamesBySteamAppIds').mockResolvedValue([
      {
        appId: 329050,
        game: { id: 20022, name: 'Devil May Cry 4: Special Edition' }
      }
    ] as never)
  })

  function build() {
    const userRepository = fakeUserRepository({
      findUserById: vi.fn().mockResolvedValue({ id: 'user-1' }),
      findUserGame: vi.fn().mockResolvedValue(null),
      addGameToUserLibrary: vi.fn().mockResolvedValue({ igdbId: 20022 }),
      createUserGameStats: vi.fn().mockResolvedValue({ completions: 0 }),
      recordLastPlayed: vi.fn().mockResolvedValue(undefined),
      upsertUserGameHours: vi.fn().mockResolvedValue({ hoursPlayed: 1 })
    })
    const service = new SteamService(
      userRepository,
      fakeGameCacheService(),
      platformServiceFor(userRepository)
    )
    return { service, userRepository }
  }

  it('imports a borrowed game that only shows up as recently played, in progress, with its hours', async () => {
    vi.spyOn(SteamApiService, 'getOwnedGames').mockResolvedValue([])
    vi.spyOn(SteamApiService, 'getRecentlyPlayedGames').mockResolvedValue([
      {
        appid: 329050,
        name: 'Devil May Cry 4 Special Edition',
        playtime_forever: 894
      }
    ])
    const { service, userRepository } = build()

    await service.runImport('user-1')

    expect(userRepository.addGameToUserLibrary).toHaveBeenCalledWith(
      expect.objectContaining({ igdbId: 20022, statusIds: 3 })
    )
    expect(lastPlatformRepository.savePlatform).toHaveBeenCalledWith(
      expect.anything(),
      'STEAM',
      'PC',
      expect.objectContaining({ hoursPlayed: 14.9 }),
      expect.anything()
    )
  })

  it('does not import the same game twice when it is owned and recently played', async () => {
    vi.spyOn(SteamApiService, 'getOwnedGames').mockResolvedValue([
      {
        appid: 329050,
        name: 'Devil May Cry 4 Special Edition',
        playtime_forever: 600,
        rtime_last_played: Math.floor(Date.now() / 1000)
      }
    ])
    vi.spyOn(SteamApiService, 'getRecentlyPlayedGames').mockResolvedValue([
      {
        appid: 329050,
        name: 'Devil May Cry 4 Special Edition',
        playtime_forever: 894
      }
    ])
    const { service, userRepository } = build()

    await service.runImport('user-1')

    expect(userRepository.addGameToUserLibrary).toHaveBeenCalledTimes(1)
    expect(lastPlatformRepository.savePlatform).toHaveBeenCalledTimes(1)
    expect(lastPlatformRepository.savePlatform).toHaveBeenCalledWith(
      expect.anything(),
      'STEAM',
      'PC',
      expect.objectContaining({ hoursPlayed: 10 }),
      expect.anything()
    )
  })

  it('still imports the owned games when the recently played list cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(SteamApiService, 'getOwnedGames').mockResolvedValue([
      {
        appid: 329050,
        name: 'Devil May Cry 4 Special Edition',
        playtime_forever: 600,
        rtime_last_played: Math.floor(Date.now() / 1000)
      }
    ])
    vi.spyOn(SteamApiService, 'getRecentlyPlayedGames').mockRejectedValue(
      new SteamApiError('Steam responded 503 for GetRecentlyPlayedGames', 503)
    )
    const { service, userRepository } = build()

    await expect(service.runImport('user-1')).resolves.toBeDefined()

    expect(userRepository.addGameToUserLibrary).toHaveBeenCalledTimes(1)
  })

  it('survives the API key missing for the extra call', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(SteamApiService, 'getOwnedGames').mockResolvedValue([])
    vi.spyOn(SteamApiService, 'getRecentlyPlayedGames').mockRejectedValue(
      new Error('STEAM_API_KEY environment variable is required')
    )
    const { service } = build()

    await expect(service.runImport('user-1')).resolves.toBeDefined()
  })

  describe('SteamService.runImport 100% mark', () => {
    beforeEach(() => {
      vi.spyOn(SteamApiService, 'getWishlist').mockResolvedValue([])
      vi.spyOn(IGDBService, 'getTimeToBeatByGameIds').mockResolvedValue(
        new Map()
      )
      vi.spyOn(IGDBService, 'getGamesBySteamAppIds').mockResolvedValue([
        { appId: 730, game: { id: 2, name: 'Game' } }
      ] as never)
      vi.spyOn(
        SteamApiService,
        'getGlobalAchievementPercentages'
      ).mockResolvedValue(null)
    })

    async function run(achieved: number, total: number) {
      const markHundredPercentFromImport = vi.fn().mockResolvedValue(true)
      const userRepository = fakeUserRepository({
        findUserById: vi.fn().mockResolvedValue({ id: 'user-1' }),
        findUserGame: vi.fn().mockResolvedValue(null),
        addGameToUserLibrary: vi.fn().mockResolvedValue({ igdbId: 2 }),
        createUserGameStats: vi.fn().mockResolvedValue({ completions: 0 }),
        recordLastPlayed: vi.fn().mockResolvedValue(undefined),
        upsertUserGameHours: vi.fn().mockResolvedValue({ hoursPlayed: 1 }),
        markHundredPercentFromImport
      })
      vi.spyOn(SteamApiService, 'getOwnedGames').mockResolvedValue([
        {
          appid: 730,
          name: 'Game',
          playtime_forever: 600,
          rtime_last_played: Math.floor(Date.now() / 1000)
        }
      ])
      vi.spyOn(SteamApiService, 'getPlayerAchievements').mockResolvedValue({
        achieved,
        total,
        achievedApiNames: [],
        unlockTimesByName: new Map()
      })
      const service = new SteamService(
        userRepository,
        fakeGameCacheService(),
        platformServiceFor(userRepository)
      )
      await service.runImport('user-1')
      return markHundredPercentFromImport
    }

    it('asks for the 100% mark when every achievement is unlocked', async () => {
      const mark = await run(20, 20)

      expect(mark).toHaveBeenCalledWith(2, 'user-1')
    })

    it('does not ask for the mark when some achievements are still locked', async () => {
      const mark = await run(18, 20)

      expect(mark).not.toHaveBeenCalled()
    })

    it('does not ask for the mark on a game with too few achievements to tell', async () => {
      const mark = await run(2, 2)

      expect(mark).not.toHaveBeenCalled()
    })
  })
})

describe('earliestWishlistItem', () => {
  const item = (dateAdded?: number) => ({ appid: 1, name: 'App 1', dateAdded })

  it('keeps the earliest date when two accounts wishlist the same game', () => {
    expect(earliestWishlistItem(item(200), item(100)).dateAdded).toBe(100)
    expect(earliestWishlistItem(item(100), item(200)).dateAdded).toBe(100)
  })

  it('prefers a known date over a missing one', () => {
    expect(earliestWishlistItem(item(), item(100)).dateAdded).toBe(100)
    expect(earliestWishlistItem(item(100), item()).dateAdded).toBe(100)
    expect(earliestWishlistItem(undefined, item(100)).dateAdded).toBe(100)
  })
})
