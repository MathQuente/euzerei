import { describe, it, expect, vi, afterEach } from 'vitest'
import { EROTIC_EXCEPTION_IDS, IGDBService } from './igdb.service'
import { IGDBGame } from '../types/igdb'
import { MIN_HYPES, MIN_TOTAL_RATING_COUNT } from '../utils/catalog-popularity'

type RequestFn = (endpoint: string, body: string) => Promise<unknown>

function mockRequest(rows: Record<string, unknown>[]) {
  return vi
    .spyOn(IGDBService as unknown as { request: RequestFn }, 'request')
    .mockResolvedValue(rows)
}

function game(id: number): IGDBGame {
  return { id, name: `Game ${id}` } as IGDBGame
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('IGDBService.getGamesByExternalIds', () => {
  it('returns empty without calling IGDB when no uids are given', async () => {
    const request = mockRequest([])

    const result = await IGDBService.getGamesByExternalIds([], 36)

    expect(result).toEqual([])
    expect(request).not.toHaveBeenCalled()
  })

  it('filters external_games by the given source and maps uid to game', async () => {
    const request = mockRequest([
      { uid: '205023', game: 10 },
      { uid: '233449', game: 20 }
    ])
    vi.spyOn(IGDBService, 'getGamesByIds').mockResolvedValue([
      game(10),
      game(20)
    ])

    const result = await IGDBService.getGamesByExternalIds(
      ['205023', '233449'],
      36
    )

    expect(request).toHaveBeenCalledWith(
      'external_games',
      expect.stringContaining(
        'where uid = ("205023","233449") & external_game_source = 36;'
      )
    )
    expect(result).toEqual([
      { uid: '205023', game: game(10) },
      { uid: '233449', game: game(20) }
    ])
  })

  it('pages through external_games when a batch has more rows than one page', async () => {
    const firstPage = Array.from({ length: 500 }, (_, i) => ({
      uid: String(i),
      game: 10
    }))
    const request = vi
      .spyOn(IGDBService as unknown as { request: RequestFn }, 'request')
      .mockResolvedValueOnce(firstPage)
      .mockResolvedValueOnce([{ uid: '500', game: 20 }])
    vi.spyOn(IGDBService, 'getGamesByIds').mockResolvedValue([
      game(10),
      game(20)
    ])

    const result = await IGDBService.getGamesByExternalIds(
      firstPage.map(row => row.uid),
      36
    )

    expect(request).toHaveBeenCalledTimes(2)
    expect(request.mock.calls[0][1]).toContain(
      'sort id asc; limit 500; offset 0;'
    )
    expect(request.mock.calls[1][1]).toContain('limit 500; offset 500;')
    expect(result).toHaveLength(501)
  })

  it('fetches each IGDB game once when several uids point to it', async () => {
    mockRequest([
      { uid: '1', game: 10 },
      { uid: '2', game: 10 }
    ])
    const getGamesByIds = vi
      .spyOn(IGDBService, 'getGamesByIds')
      .mockResolvedValue([game(10)])

    const result = await IGDBService.getGamesByExternalIds(['1', '2'], 36)

    expect(getGamesByIds).toHaveBeenCalledWith([10])
    expect(result).toHaveLength(2)
  })

  it('drops uids whose IGDB game could not be fetched', async () => {
    mockRequest([
      { uid: '1', game: 10 },
      { uid: '2', game: 99 }
    ])
    vi.spyOn(IGDBService, 'getGamesByIds').mockResolvedValue([game(10)])

    const result = await IGDBService.getGamesByExternalIds(['1', '2'], 36)

    expect(result).toEqual([{ uid: '1', game: game(10) }])
  })
})

describe('IGDBService.getGamesBySteamAppIds', () => {
  it('delegates to the Steam source and converts uids back to numbers', async () => {
    const getGamesByExternalIds = vi
      .spyOn(IGDBService, 'getGamesByExternalIds')
      .mockResolvedValue([{ uid: '440', game: game(10) }])

    const result = await IGDBService.getGamesBySteamAppIds([440])

    expect(getGamesByExternalIds).toHaveBeenCalledWith(
      ['440'],
      IGDBService.STEAM_EXTERNAL_GAME_SOURCE
    )
    expect(result).toEqual([{ appId: 440, game: game(10) }])
  })
})

describe('IGDBService.searchGamesByName', () => {
  it('searches the cleaned name restricted to the given platforms', async () => {
    const request = vi
      .spyOn(IGDBService as unknown as { request: RequestFn }, 'request')
      .mockResolvedValue([game(1)])

    const result = await IGDBService.searchGamesByName(
      'Far Cry® 4 "GOTY";',
      [12, 49]
    )

    expect(result).toEqual([game(1)])
    expect(request).toHaveBeenCalledWith(
      'games',
      expect.stringMatching(
        /^search "Far Cry 4 GOTY"; .*where platforms = \(12,49\); limit 10;$/
      )
    )
  })

  it('returns empty without calling IGDB when nothing is left to search', async () => {
    const request = vi
      .spyOn(IGDBService as unknown as { request: RequestFn }, 'request')
      .mockResolvedValue([])

    expect(await IGDBService.searchGamesByName('™', [12])).toEqual([])
    expect(request).not.toHaveBeenCalled()
  })
})

describe('IGDBService.getTimeToBeatByGameIds', () => {
  it('returns empty without calling IGDB when no ids are given', async () => {
    const request = mockRequest([])

    const result = await IGDBService.getTimeToBeatByGameIds([])

    expect(result.size).toBe(0)
    expect(request).not.toHaveBeenCalled()
  })

  it('maps game ids to the normal time to beat and ignores rows without one', async () => {
    const request = vi
      .spyOn(IGDBService as unknown as { request: RequestFn }, 'request')
      .mockResolvedValue([
        { game_id: 10, normally: 36000 },
        { game_id: 20 },
        { game_id: 30, normally: 0 }
      ])

    const result = await IGDBService.getTimeToBeatByGameIds([10, 20, 30, 10])

    expect(request).toHaveBeenCalledWith(
      'game_time_to_beats',
      expect.stringContaining('where game_id = (10,20,30);')
    )
    expect([...result]).toEqual([[10, 36000]])
  })

  it('splits large id lists into batches of 500', async () => {
    const request = vi
      .spyOn(IGDBService as unknown as { request: RequestFn }, 'request')
      .mockResolvedValue([])

    await IGDBService.getTimeToBeatByGameIds(
      Array.from({ length: 501 }, (_, i) => i + 1)
    )

    expect(request).toHaveBeenCalledTimes(2)
  })
})

describe('IGDBService.getGameTypesByIds', () => {
  it('returns empty without calling IGDB when no ids are given', async () => {
    const request = mockRequest([])

    const result = await IGDBService.getGameTypesByIds([])

    expect(result.size).toBe(0)
    expect(request).not.toHaveBeenCalled()
  })

  it('maps game ids to their game type and ignores rows without one', async () => {
    const request = vi
      .spyOn(IGDBService as unknown as { request: RequestFn }, 'request')
      .mockResolvedValue([
        { id: 3182, game_type: 2 },
        { id: 232, game_type: 4 },
        { id: 9 }
      ])

    const result = await IGDBService.getGameTypesByIds([3182, 232, 9, 3182])

    expect(request).toHaveBeenCalledWith(
      'games',
      expect.stringContaining('where id = (3182,232,9);')
    )
    expect([...result]).toEqual([
      [3182, 2],
      [232, 4]
    ])
  })

  it('splits large id lists into batches of 500', async () => {
    const request = vi
      .spyOn(IGDBService as unknown as { request: RequestFn }, 'request')
      .mockResolvedValue([])

    await IGDBService.getGameTypesByIds(
      Array.from({ length: 501 }, (_, i) => i + 1)
    )

    expect(request).toHaveBeenCalledTimes(2)
  })
})

describe('IGDBService.suggestsEndless', () => {
  it.each([
    [[], false],
    [[1], false],
    [[1, 2], false],
    [[1, 2, 3, 4], false],
    [[2], true],
    [[2, 3], false],
    [[2, 3, 4], false],
    [[3], false],
    [[2, 4], true],
    [[2, 3, 5], true],
    [[5], true],
    [[6], true],
    [[1, 5], true],
    [[1, 2, 6], true]
  ])('modes %j -> %s', (gameModes, expected) => {
    expect(IGDBService.suggestsEndless({ gameModes, name: 'Some Game' })).toBe(
      expected
    )
  })

  it('suggests endless for a known franchise even with single player and no modes', () => {
    expect(
      IGDBService.suggestsEndless({
        gameModes: [1, 2, 3],
        name: 'EA Sports FC 26'
      })
    ).toBe(true)
    expect(
      IGDBService.suggestsEndless({
        gameModes: [],
        name: 'EA Sports FC 27: Ultimate Plus Edition'
      })
    ).toBe(true)
  })
})

describe('IGDBService.isEndlessFranchise', () => {
  it.each([
    'EA Sports FC 24',
    'EA Sports FC 26: Icons Edition',
    'EA Sports FC 27',
    'FIFA 15',
    'EA Sports FIFA 18',
    'FIFA 23',
    'NBA 2K15',
    'NBA 2K26',
    'Madden NFL 16',
    'Madden NFL 26',
    'EA Sports Madden NFL 25: Deluxe Edition',
    'NHL 16',
    'NHL 26',
    'NBA 2K30',
    'Madden NFL 30',
    'NHL 30'
  ])('matches %s', name => {
    expect(IGDBService.isEndlessFranchise(name)).toBe(true)
  })

  it.each([
    'FC 26 Quiz',
    'FIFA 14',
    'FIFA 24',
    'NHL 94',
    'NHL 15',
    'Madden NFL 15',
    'NBA 2K14',
    'EA Sports FIFA 18 & NHL 18 Bundle',
    'EA Sports FIFA 18 and Need for Speed Payback Bundle',
    'Elden Ring',
    'Valorant'
  ])('does not match %s', name => {
    expect(IGDBService.isEndlessFranchise(name)).toBe(false)
  })
})

describe('IGDBService.joinAlternativeNames', () => {
  it('joins unique trimmed names and returns null when there are none', () => {
    expect(
      IGDBService.joinAlternativeNames([
        { name: 'FIFA 13: World Class Soccer' },
        { name: ' FIFA 13: World Class Soccer ' },
        { name: '' }
      ])
    ).toBe('FIFA 13: World Class Soccer')
    expect(IGDBService.joinAlternativeNames([])).toBeNull()
    expect(IGDBService.joinAlternativeNames(undefined)).toBeNull()
  })

  it('keeps the original IGDB name searchable when the display name changes', () => {
    const input = IGDBService.toGameCacheInput({
      id: 2153,
      name: 'FIFA Soccer 13',
      alternative_names: [{ name: 'FIFA 13: World Class Soccer' }]
    } as IGDBGame)

    expect(input.name).toBe('FIFA 13')
    expect(input.alternativeNames).toBe(
      'FIFA Soccer 13 | FIFA 13: World Class Soccer'
    )
  })

  it('stores them on the cache input', () => {
    expect(
      IGDBService.toGameCacheInput({
        id: 1,
        name: 'Some Game',
        alternative_names: [{ name: 'Some Alias' }]
      } as IGDBGame).alternativeNames
    ).toBe('Some Alias')
  })
})

describe('IGDBService.toGameCacheInput', () => {
  it('stores how exact the release date is, from release_dates', () => {
    const YEAR_END = 1798675200 // 2026-12-31

    expect(
      IGDBService.toGameCacheInput({
        id: 1,
        name: 'A',
        first_release_date: YEAR_END,
        release_dates: [{ date: YEAR_END, date_format: 2 }]
      } as IGDBGame).releaseDatePrecision
    ).toBe('year')
    expect(
      IGDBService.toGameCacheInput({
        id: 2,
        name: 'B',
        first_release_date: 1795046400,
        release_dates: [{ date: 1795046400, date_format: 0 }]
      } as IGDBGame).releaseDatePrecision
    ).toBe('day')
  })

  it('leaves the precision unknown without release_dates or without a date', () => {
    expect(
      IGDBService.toGameCacheInput({
        id: 1,
        name: 'A',
        first_release_date: 1795046400
      } as IGDBGame).releaseDatePrecision
    ).toBeUndefined()
    expect(
      IGDBService.toGameCacheInput({
        id: 2,
        name: 'B',
        release_dates: [{ date: 1795046400, date_format: 0 }]
      } as IGDBGame).releaseDatePrecision
    ).toBeUndefined()
  })

  it('keeps the numeric game mode ids', () => {
    const input = IGDBService.toGameCacheInput({
      id: 1,
      name: 'Valorant',
      game_modes: [
        { id: 2, name: 'Multiplayer' },
        { id: 6, name: 'Battle Royale' }
      ]
    } as IGDBGame)

    expect(input.gameModes).toEqual([2, 6])
  })

  it('returns an empty list when the modes are missing or have no id', () => {
    expect(
      IGDBService.toGameCacheInput({ id: 1, name: 'A' } as IGDBGame).gameModes
    ).toEqual([])
    expect(
      IGDBService.toGameCacheInput({
        id: 2,
        name: 'B',
        game_modes: [{ name: 'Multiplayer' }]
      } as IGDBGame).gameModes
    ).toEqual([])
  })
})

describe('IGDBService.getGameStatusByIds', () => {
  it('returns an empty map without calling IGDB when no ids are given', async () => {
    const request = mockRequest([])

    expect((await IGDBService.getGameStatusByIds([])).size).toBe(0)
    expect(request).not.toHaveBeenCalled()
  })

  it('maps the status id and uses null when IGDB omits the field', async () => {
    const request = vi
      .spyOn(IGDBService as unknown as { request: RequestFn }, 'request')
      .mockResolvedValue([{ id: 288169, game_status: 7 }, { id: 81249 }])

    const result = await IGDBService.getGameStatusByIds([288169, 81249])

    expect(request).toHaveBeenCalledWith(
      'games',
      expect.stringContaining(
        'where id = (288169,81249); fields id,game_status;'
      )
    )
    expect(result.get(288169)).toBe(7)
    expect(result.get(81249)).toBeNull()
  })
})

describe('IGDBService status in the cache input and listings', () => {
  it('keeps the game status in the cache input, null when missing', () => {
    expect(
      IGDBService.toGameCacheInput({
        id: 1,
        name: 'A',
        game_status: 7
      } as IGDBGame).gameStatus
    ).toBe(7)
    expect(
      IGDBService.toGameCacheInput({ id: 2, name: 'B' } as IGDBGame).gameStatus
    ).toBeNull()
  })

  describe('keeps the Erotic theme (42) out of the catalog', () => {
    const EXCLUDE_EROTIC = 'themes != (42)'
    const EXCEPTION_LIST = EROTIC_EXCEPTION_IDS.join(',')

    it.each([
      ['fetchForSync', () => IGDBService.fetchForSync(0, 500)],
      [
        'fetchMissingReleasedContent',
        () => IGDBService.fetchMissingReleasedContent(0, 1000, 500)
      ],
      ['getRecentlyReleasedGames', () => IGDBService.getRecentlyReleasedGames()]
    ])('%s filters the theme', async (_name, call) => {
      const request = mockRequest([])

      await call()

      expect(request).toHaveBeenCalledWith(
        'games',
        expect.stringContaining(EXCLUDE_EROTIC)
      )
    })

    it('filters the theme in the coming soon list and in its count', async () => {
      const request = mockRequest([])
      const count = vi
        .spyOn(
          IGDBService as unknown as { countRequest: RequestFn },
          'countRequest'
        )
        .mockResolvedValue(0 as never)

      await IGDBService.getComingSoonGames(20, 0)

      expect(request).toHaveBeenCalledWith(
        'games',
        expect.stringContaining(EXCLUDE_EROTIC)
      )
      expect(count).toHaveBeenCalledWith(
        'games',
        expect.stringContaining(EXCLUDE_EROTIC)
      )
    })

    it('lists the ids of Erotic games in pages for the purge script', async () => {
      const request = mockRequest([{ id: 11 }, { id: 15 }])

      const ids = await IGDBService.fetchEroticIds(10, 500)

      expect(ids).toEqual([11, 15])
      expect(request).toHaveBeenCalledWith(
        'games',
        `fields id; where id > 10 & themes = (42) & id != (${EXCEPTION_LIST}); sort id asc; limit 500;`
      )
    })

    it('blocks a tagged game outside the exception list and lets a listed one through', async () => {
      const request = mockRequest([])

      await IGDBService.fetchForSync(0, 500)

      const query = request.mock.calls[0][1] as string
      expect(query).toContain(`(themes != (42) | id = (${EXCEPTION_LIST}))`)
      expect(EROTIC_EXCEPTION_IDS).toContain(12328)
      expect(EROTIC_EXCEPTION_IDS).not.toContain(1)
      expect(query).not.toMatch(/ & themes != \(42\)/)
    })

    it('keeps the exception list sorted, unique and with every approved game', () => {
      expect([...EROTIC_EXCEPTION_IDS].sort((a, b) => a - b)).toEqual(
        EROTIC_EXCEPTION_IDS
      )
      expect(new Set(EROTIC_EXCEPTION_IDS).size).toBe(
        EROTIC_EXCEPTION_IDS.length
      )
      expect(EROTIC_EXCEPTION_IDS).toHaveLength(22)
    })

    it('does not filter the title matcher used by the platform imports', async () => {
      const request = mockRequest([])

      await IGDBService.searchGamesByName('zelda', [6])

      expect(request).toHaveBeenCalledWith(
        'games',
        expect.not.stringContaining(EXCLUDE_EROTIC)
      )
    })
  })

  it('asks IGDB for game_status when syncing', async () => {
    const request = mockRequest([])

    await IGDBService.fetchForSync(0, 500)

    expect(request).toHaveBeenCalledWith(
      'games',
      expect.stringContaining('parent_game,game_status;')
    )
  })

  it('leaves rumored games out of the coming soon list and its count', async () => {
    const request = mockRequest([])
    const count = vi
      .spyOn(
        IGDBService as unknown as { countRequest: RequestFn },
        'countRequest'
      )
      .mockResolvedValue(0 as never)

    await IGDBService.getComingSoonGames(20, 0)

    expect(request).toHaveBeenCalledWith(
      'games',
      expect.stringContaining('& game_status != 7;')
    )
    expect(count).toHaveBeenCalledWith(
      'games',
      expect.stringContaining('& game_status != 7;')
    )
  })

  it('leaves editions out of the coming soon list and of its count', async () => {
    const request = mockRequest([])
    const count = vi
      .spyOn(
        IGDBService as unknown as { countRequest: RequestFn },
        'countRequest'
      )
      .mockResolvedValue(0 as never)

    await IGDBService.getComingSoonGames(20, 0)

    expect(request).toHaveBeenCalledWith(
      'games',
      expect.stringContaining('& version_parent = null &')
    )
    expect(count).toHaveBeenCalledWith(
      'games',
      expect.stringContaining('& version_parent = null &')
    )
  })
})

describe('IGDBService lookups that feed games_cache', () => {
  it.each([
    ['getGameById', () => IGDBService.getGameById(1)],
    ['getGamesByIds', () => IGDBService.getGamesByIds([1])],
    ['searchGamesByName', () => IGDBService.searchGamesByName('zelda', [6])]
  ])('%s requests game_status', async (_name, call) => {
    const request = mockRequest([])

    await call()

    expect(request).toHaveBeenCalledWith(
      'games',
      expect.stringContaining('game_status')
    )
  })

  it('asks for twelve similar games so hidden ones can be dropped', async () => {
    const request = vi
      .spyOn(IGDBService as unknown as { request: RequestFn }, 'request')
      .mockResolvedValueOnce([
        { similar_games: Array.from({ length: 20 }, (_, i) => i + 1) }
      ])
      .mockResolvedValueOnce([])

    await IGDBService.getSimilarGames(5)

    expect(request).toHaveBeenLastCalledWith(
      'games',
      expect.stringContaining('where id = (1,2,3,4,5,6,7,8,9,10,11,12);')
    )
    expect(request).toHaveBeenLastCalledWith(
      'games',
      expect.stringContaining('limit 12;')
    )
  })
})

describe('IGDBService game type (replaces the retired category)', () => {
  it.each([
    ['game_type 8', { game_type: 8 }, 8],
    ['game_type 8 over a stale category 3', { game_type: 8, category: 3 }, 8],
    ['only the old category 3', { category: 3 }, 3],
    ['game_type 0 (main game), not treated as missing', { game_type: 0 }, 0],
    ['neither field', {}, -1]
  ])('caches %s as category %i', (_label, fields, expected) => {
    const input = IGDBService.toGameCacheInput({
      id: 1,
      name: 'A',
      ...fields
    } as IGDBGame)

    expect(input.category).toBe(expected)
    expect(IGDBService.getGameType(fields)).toBe(expected)
  })

  it('maps game_type, category and parent in getCategoryAndParentByIds', async () => {
    const request = mockRequest([
      { id: 1, game_type: 8, parent_game: 5 },
      { id: 2, category: 3 },
      { id: 3 },
      { id: 4, game_type: 0 }
    ])

    const result = await IGDBService.getCategoryAndParentByIds([1, 2, 3, 4])

    expect(result.get(1)).toEqual({ category: 8, parentGameId: 5 })
    expect(result.get(2)).toEqual({ category: 3, parentGameId: null })
    expect(result.get(3)).toEqual({ category: -1, parentGameId: null })
    expect(result.get(4)).toEqual({ category: 0, parentGameId: null })
    expect(request).toHaveBeenCalledWith(
      'games',
      expect.stringContaining('game_type')
    )
  })

  it.each([
    ['getGamesByIds', () => IGDBService.getGamesByIds([1])],
    ['searchGamesByName', () => IGDBService.searchGamesByName('zelda', [6])],
    ['fetchForSync', () => IGDBService.fetchForSync(0, 500)],
    [
      'fetchMissingReleasedContent',
      () => IGDBService.fetchMissingReleasedContent(0, 1000, 500)
    ],
    ['getRecentlyReleasedGames', () => IGDBService.getRecentlyReleasedGames()],
    ['getComingSoonGames', () => IGDBService.getComingSoonGames(20, 0)]
  ])('%s requests game_type in the fields', async (_name, call) => {
    const request = mockRequest([])
    vi.spyOn(
      IGDBService as unknown as { countRequest: () => Promise<number> },
      'countRequest'
    ).mockResolvedValue(0)

    await call()

    const bodies = request.mock.calls.map(([, body]) => String(body))
    expect(bodies.some(body => /fields [^;]*game_type/.test(body))).toBe(true)
  })

  it('getSimilarGames requests game_type for the similar games', async () => {
    const request = vi
      .spyOn(IGDBService as unknown as { request: RequestFn }, 'request')
      .mockResolvedValueOnce([{ similar_games: [1, 2] }])
      .mockResolvedValueOnce([])

    await IGDBService.getSimilarGames(5)

    expect(request).toHaveBeenLastCalledWith(
      'games',
      expect.stringMatching(/fields [^;]*game_type/)
    )
  })
})

describe('IGDBService.getGameTypesByIds with unusable values', () => {
  it('ignores a null or missing game_type instead of reporting it', async () => {
    mockRequest([
      { id: 1, game_type: 8 },
      { id: 2, game_type: null },
      { id: 3 },
      { id: 4, game_type: 0 }
    ])

    const result = await IGDBService.getGameTypesByIds([1, 2, 3, 4])

    expect([...result.entries()]).toEqual([
      [1, 8],
      [4, 0]
    ])
  })
})

describe('IGDBService detail queries request game_type', () => {
  it('getGameById asks for game_type', async () => {
    const request = mockRequest([])

    await IGDBService.getGameById(1)

    expect(request).toHaveBeenCalledWith(
      'games',
      expect.stringMatching(/fields [^;]*game_type/)
    )
  })

  it('getRelatedGames asks for a cover only on packs', async () => {
    const request = mockRequest([])

    await IGDBService.getRelatedGames(1)

    expect(request).toHaveBeenCalledWith(
      'games',
      expect.stringMatching(/\(cover != null \| game_type != 13\)/)
    )
  })

  it('getRelatedGames leaves out e-Reader cards but keeps e-Reader ports', async () => {
    const request = mockRequest([])

    await IGDBService.getRelatedGames(1)

    expect(request).toHaveBeenCalledWith(
      'games',
      expect.stringMatching(
        /where [^;]*\(platforms != \(510\) \| game_type = 11\)/
      )
    )
  })

  it('getRelatedGames asks for game_type', async () => {
    const request = mockRequest([])

    await IGDBService.getRelatedGames(1)

    expect(request).toHaveBeenCalledWith(
      'games',
      expect.stringMatching(/fields [^;]*game_type/)
    )
  })
})

describe('IGDBService release dates for the cache', () => {
  it.each([
    [1793836800, 1793836800],
    [-86400, -86400],
    [0, null],
    [undefined, null],
    [null, null],
    [IGDBService.INT4_MAX, IGDBService.INT4_MAX],
    [IGDBService.INT4_MAX + 1, null],
    [IGDBService.INT4_MIN, IGDBService.INT4_MIN],
    [IGDBService.INT4_MIN - 1, null]
  ])('toCacheReleaseDate(%s) is %s', (epoch, expected) => {
    expect(IGDBService.toCacheReleaseDate(epoch)).toBe(expected)
  })

  it('keeps toGameCacheInput consistent with toCacheReleaseDate', () => {
    expect(
      IGDBService.toGameCacheInput({
        id: 1,
        name: 'A',
        first_release_date: IGDBService.INT4_MAX + 1
      } as IGDBGame).releaseDate
    ).toBeUndefined()
    expect(
      IGDBService.toGameCacheInput({
        id: 1,
        name: 'A',
        first_release_date: 1793836800
      } as IGDBGame).releaseDate
    ).toBe(1793836800)
  })

  it('getReleaseInfoByIds maps date and status, nulls the missing ones and skips absent ids', async () => {
    const request = mockRequest([
      { id: 1, first_release_date: 1793836800, game_status: 0 },
      { id: 2 },
      { id: 3, first_release_date: IGDBService.INT4_MAX + 1, game_status: 4 }
    ])

    const result = await IGDBService.getReleaseInfoByIds([1, 2, 3, 4, 1])

    expect(result.get(1)).toEqual({ releaseDate: 1793836800, gameStatus: 0 })
    expect(result.get(2)).toEqual({ releaseDate: null, gameStatus: null })
    expect(result.get(3)).toEqual({ releaseDate: null, gameStatus: 4 })
    expect(result.has(4)).toBe(false)
    expect(request).toHaveBeenCalledWith(
      'games',
      expect.stringMatching(/fields id,first_release_date,game_status;/)
    )
  })

  it('getReleaseInfoByIds does not call IGDB without ids', async () => {
    const request = mockRequest([])

    expect((await IGDBService.getReleaseInfoByIds([])).size).toBe(0)
    expect(request).not.toHaveBeenCalled()
  })
})

describe('IGDBService.getCoverUrlsByIds', () => {
  it('formats the cover url, nulls a game without cover and leaves out absent ids', async () => {
    const request = mockRequest([
      {
        id: 1,
        cover: { url: '//images.igdb.com/igdb/image/upload/t_thumb/coc7pg.jpg' }
      },
      { id: 2 },
      { id: 3, cover: {} }
    ])

    const result = await IGDBService.getCoverUrlsByIds([1, 2, 3, 4, 1])

    expect(result.get(1)).toBe(
      'https://images.igdb.com/igdb/image/upload/t_cover_big/coc7pg.jpg'
    )
    expect(result.get(2)).toBeNull()
    expect(result.get(3)).toBeNull()
    expect(result.has(4)).toBe(false)
    expect(request).toHaveBeenCalledWith(
      'games',
      expect.stringMatching(/fields id,cover\.url;/)
    )
  })

  it('does not call IGDB without ids', async () => {
    const request = mockRequest([])

    expect((await IGDBService.getCoverUrlsByIds([])).size).toBe(0)
    expect(request).not.toHaveBeenCalled()
  })
})

describe('IGDBService popular set for the cache', () => {
  it('fetchPopularForSync asks for the popular games with the cursor and the theme filter', async () => {
    const request = mockRequest([])

    await IGDBService.fetchPopularForSync(1234, 500)

    const query = request.mock.calls[0][1] as string
    expect(query).toContain('where id > 1234 & cover != null &')
    expect(query).toContain('(themes != (42) | id = (')
    expect(query).toContain(
      `(total_rating_count >= ${MIN_TOTAL_RATING_COUNT} | hypes >= ${MIN_HYPES})`
    )
    expect(query).toContain('sort id asc; limit 500;')
    expect(query).toMatch(
      /fields [^;]*hypes,total_rating_count[^;]*game_status;/
    )
  })

  it('keeps the same field list in the three sync queries', async () => {
    const request = mockRequest([])

    await IGDBService.fetchForSync(0, 500)
    await IGDBService.fetchMissingReleasedContent(0, 1000, 500)
    await IGDBService.fetchPopularForSync(0, 500)

    const lists = request.mock.calls.map(
      ([, body]) => /fields ([^;]*);/.exec(String(body))![1]
    )
    expect(new Set(lists).size).toBe(1)
  })

  it('shares the popularity thresholds with the catalog constants', () => {
    expect(IGDBService.MIN_HYPES).toBe(MIN_HYPES)
    expect(IGDBService.MIN_TOTAL_RATING_COUNT).toBe(MIN_TOTAL_RATING_COUNT)
  })

  it('getPopularityByIds maps the counters, uses 0 for an omitted field and leaves out absent ids', async () => {
    const request = mockRequest([
      { id: 1, hypes: 4, total_rating_count: 20 },
      { id: 2, total_rating_count: 7 },
      { id: 3 }
    ])

    const result = await IGDBService.getPopularityByIds([1, 2, 3, 4, 1])

    expect(result.get(1)).toEqual({ hypes: 4, totalRatingCount: 20 })
    expect(result.get(2)).toEqual({ hypes: 0, totalRatingCount: 7 })
    expect(result.get(3)).toEqual({ hypes: 0, totalRatingCount: 0 })
    expect(result.has(4)).toBe(false)
    expect(request).toHaveBeenCalledWith(
      'games',
      expect.stringMatching(/fields id,hypes,total_rating_count;/)
    )
  })

  it('getPopularityByIds does not call IGDB without ids', async () => {
    const request = mockRequest([])

    expect((await IGDBService.getPopularityByIds([])).size).toBe(0)
    expect(request).not.toHaveBeenCalled()
  })
})

describe('IGDBService.getRelatedGames', () => {
  it('drops bundles, rumored games and cancelled games without a date', async () => {
    vi.spyOn(
      IGDBService as unknown as { request: RequestFn },
      'request'
    ).mockResolvedValue([
      { id: 1, name: 'Expansion', game_status: 0, first_release_date: 1 },
      { id: 2, name: 'Big Bundle', game_status: 0 },
      { id: 3, name: 'Rumored DLC', game_status: 7 },
      { id: 4, name: 'Cancelled DLC', game_status: 6 },
      {
        id: 5,
        name: 'Cancelled but dated',
        game_status: 6,
        first_release_date: 1
      }
    ])

    const result = await IGDBService.getRelatedGames(10)

    expect(result.map(g => g.id)).toEqual([1, 5])
  })
})

describe('IGDBService.getReleaseCutoffEpoch', () => {
  const midnightUtc = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 1000

  afterEach(() => {
    vi.useRealTimers()
  })

  function cutoffAt(instant: string) {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(instant))
    return IGDBService.getReleaseCutoffEpoch()
  }

  it('is midnight UTC of the next day in Brazil, the way IGDB stores release dates', () => {
    expect(cutoffAt('2026-11-18T13:00:00Z')).toBe(midnightUtc('2026-11-19'))
  })

  it('keeps a game dated tomorrow in "coming soon" and one dated today out of it', () => {
    const cutoff = cutoffAt('2026-11-18T13:00:00Z')

    expect(midnightUtc('2026-11-19')).toBeGreaterThanOrEqual(cutoff)
    expect(midnightUtc('2026-11-18')).toBeLessThan(cutoff)
  })

  it('keeps the same cutoff until it is midnight in Fortaleza, then moves one day', () => {
    expect(cutoffAt('2026-11-19T02:59:00Z')).toBe(midnightUtc('2026-11-19'))
    expect(cutoffAt('2026-11-19T03:00:00Z')).toBe(midnightUtc('2026-11-20'))
  })

  it('crosses a month and a year boundary', () => {
    expect(cutoffAt('2026-12-31T20:00:00Z')).toBe(midnightUtc('2027-01-01'))
    expect(cutoffAt('2026-02-28T12:00:00Z')).toBe(midnightUtc('2026-03-01'))
  })
})

describe('IGDBService queries that feed games_cache ask for the date format', () => {
  it.each([
    ['getGamesByIds', () => IGDBService.getGamesByIds([1])],
    ['searchGamesByName', () => IGDBService.searchGamesByName('zelda', [6])],
    ['fetchForSync', () => IGDBService.fetchForSync(0, 500)],
    [
      'fetchMissingReleasedContent',
      () => IGDBService.fetchMissingReleasedContent(0, 1000, 500)
    ]
  ])('%s requests release_dates.date and date_format', async (_name, call) => {
    const request = mockRequest([])

    await call()

    const bodies = request.mock.calls.map(([, body]) => String(body))
    expect(
      bodies.some(body =>
        /fields [^;]*release_dates\.date,release_dates\.date_format/.test(body)
      )
    ).toBe(true)
  })
})

describe('IGDBService.getReleaseInfoWithDatesByIds', () => {
  it('asks for the date and the date format and normalizes the date like the cache', async () => {
    const request = mockRequest([
      {
        id: 1,
        first_release_date: 1798675200,
        release_dates: [{ date: 1798675200, date_format: 2 }],
        game_status: 4
      },
      { id: 2 }
    ])

    const info = await IGDBService.getReleaseInfoWithDatesByIds([1, 2, 1])

    expect(request).toHaveBeenCalledTimes(1)
    expect(String(request.mock.calls[0][1])).toContain(
      'release_dates.date,release_dates.date_format'
    )
    expect(info.get(1)).toEqual({
      releaseDate: 1798675200,
      releaseDates: [{ date: 1798675200, date_format: 2 }],
      gameStatus: 4
    })
    expect(info.get(2)).toEqual({
      releaseDate: null,
      releaseDates: undefined,
      gameStatus: null
    })
  })
})

describe('IGDBService.getReleaseInfoWithDatesByIds chunks', () => {
  it('asks IGDB for at most 500 ids at a time', async () => {
    const request = mockRequest([])
    const ids = Array.from({ length: 1200 }, (_, i) => i + 1)

    await IGDBService.getReleaseInfoWithDatesByIds(ids)

    expect(request).toHaveBeenCalledTimes(3)
    const sizes = request.mock.calls.map(
      ([, body]) =>
        /where id = \(([^)]*)\)/.exec(String(body))?.[1].split(',').length
    )
    expect(sizes).toEqual([500, 500, 200])
  })
})
