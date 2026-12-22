export const GAME_CACHE_SORT_BY = [
  'name',
  'release_date',
  'rating',
  'relevance',
  'popularity'
] as const
export type GameCacheSortBy = (typeof GAME_CACHE_SORT_BY)[number]
export type GameCacheSortOrder = 'asc' | 'desc'
