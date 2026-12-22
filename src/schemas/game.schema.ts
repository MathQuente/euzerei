import { GAME_CACHE_SORT_BY } from '../types/game-cache'
import { z } from 'zod'
import { parsePlatformFilterKeys } from '../utils/game-platform-filter'
import { RELEASE_PRECISIONS } from '../utils/release-precision'

export const PrecisionSchema = z.enum(RELEASE_PRECISIONS)

export const IGDBGameSchema = z.object({
  igdbId: z.number(),
  slug: z.string().nullable().optional(),
  name: z.string(),
  coverUrl: z.string().nullable(),
  summary: z.string().optional(),
  genres: z.array(z.string()).optional(),
  platforms: z.array(z.string()).optional(),
  releaseDate: z.number().optional(),
  releaseDatePrecision: PrecisionSchema.optional(),
  rating: z.number().nullable(),
  developers: z.array(z.string()).optional(),
  publishers: z.array(z.string()).optional(),
  category: z.number(),
  missingPcStores: z.array(z.enum(['STEAM', 'EPIC'])).optional(),
  parentGameId: z.number().nullable(),
  parentGame: z
    .object({
      igdbId: z.number(),
      slug: z.string().nullable().optional(),
      name: z.string(),
      coverUrl: z.string().nullable(),
      platforms: z.array(z.string()).optional()
    })
    .optional(),
  releaseDates: z
    .array(
      z.object({
        platformName: z.string(),
        date: z.number().nullable(),
        precision: PrecisionSchema.optional()
      })
    )
    .optional(),
  status: z.string().optional(),
  completions: z.number().optional(),
  hoursPlayed: z.number().optional(),
  screenshots: z
    .array(z.object({ thumbUrl: z.string(), fullUrl: z.string() }))
    .optional(),
  videos: z
    .array(z.object({ videoId: z.string(), name: z.string() }))
    .optional()
})

export const GameParamsSchema = z.object({
  igdbId: z.coerce.number().int()
})

export const GameSlugParamsSchema = z.object({
  slug: z.string().min(1)
})

export const GameQueryStringSchema = z.object({
  query: z.string().max(100).optional(),
  pageIndex: z.coerce.number().int().min(0).max(10000).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  sortBy: z.enum(GAME_CACHE_SORT_BY).catch('release_date'),
  sortOrder: z.enum(['asc', 'desc']).catch('desc'),
  platforms: z
    .union([z.string().max(200), z.array(z.string()).max(20)])
    .optional()
    .catch(undefined)
    .transform(parsePlatformFilterKeys)
})

export const ComingSoonQueryStringSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(36),
  pageIndex: z.coerce.number().int().min(0).max(10000).default(0)
})

export const GetGameResponseSchema = z.object({
  game: IGDBGameSchema,
  relatedGames: z.array(IGDBGameSchema)
})

export const GetGamesResponseSchema = z.object({
  games: z.array(IGDBGameSchema),
  total: z.number()
})

export const GetSimilarGamesResponseSchema = z.object({
  similarGames: z.array(IGDBGameSchema)
})

export const GetFeaturedGamesResponseSchema = z.object({
  mostRatedGames: z.array(IGDBGameSchema),
  trendingGames: z.array(IGDBGameSchema),
  recentGames: z.array(IGDBGameSchema),
  futureGames: z.array(IGDBGameSchema)
})
