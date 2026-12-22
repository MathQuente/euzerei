import { WrappedSnapshotRepository } from '../repositories/wrapped-snapshot.repository'
import { ClientError } from '../errors/client-error'
import {
  WrappedRepository,
  type WrappedGameRow,
  type WrappedPlayedRow
} from '../repositories/wrapped.repository'
import { genreToPt } from '../utils/genre-pt'
import { brasiliaDay, completionDay } from '../utils/brasilia-time'

export const WRAPPED_FIRST_YEAR = 2026
export const WRAPPED_MAX_GAMES = 500
const REVIEW_PREVIEW_LENGTH = 400
const HOUR_BIN_LIMITS = [10, 20, 40, 80]

export type WrappedPlatformGroup =
  'PC' | 'PLAYSTATION' | 'XBOX' | 'NINTENDO' | 'OTHER'

const PLATFORM_GROUP: Record<string, WrappedPlatformGroup> = {
  STEAM: 'PC',
  EPIC: 'PC',
  GOG: 'PC',
  PLAYSTATION: 'PLAYSTATION',
  XBOX: 'XBOX',
  NINTENDO: 'NINTENDO'
}

export type WrappedScreen =
  | 'intro'
  | 'abertura'
  | 'primeiro-ultimo'
  | 'mes-a-mes'
  | 'tempo'
  | 'gigante'
  | 'generos'
  | 'novos-antigos'
  | 'notas'
  | 'analises'
  | 'plataformas'
  | 'todos'
  | 'compartilhar'

export interface WrappedGame {
  igdbId: number
  slug: string | null
  name: string
  coverUrl: string | null
  completedAt: string
  hours: number | null
  rating: number | null
  releaseYear: number | null
  genres: string[]
  platforms: WrappedPlatformGroup[]
}

export interface Wrapped {
  year: number
  total: number
  screens: WrappedScreen[]
  games: WrappedGame[]
  first: WrappedGame
  last: WrappedGame
  months: number[]
  hours: {
    total: number
    gamesWithHours: number
    bins: number[]
    giant: { igdbId: number; hours: number; percent: number } | null
  }
  genres: { name: string; count: number; igdbId: number }[]
  releases: {
    thisYear: number
    previousYear: number
    older: number
    oldestIgdbId: number | null
    newestIgdbId: number | null
  }
  ratings: {
    count: number
    average: number | null
    bins: number[]
    top: number[]
  }
  review: {
    count: number
    igdbId: number
    text: string
  } | null
  platforms: { group: WrappedPlatformGroup; count: number }[]
}

export function yearRange(year: number): { from: Date; to: Date } {
  return {
    from: new Date(Date.UTC(year, 0, 1)),
    // Até a virada em Brasília; `compute` tira o que for do outro ano.
    to: new Date(Date.UTC(year + 1, 0, 1, 3))
  }
}

function round1(n: number) {
  return Math.round(n * 10) / 10
}

function hourBin(hours: number) {
  const i = HOUR_BIN_LIMITS.findIndex(limit => hours <= limit)
  return i === -1 ? HOUR_BIN_LIMITS.length : i
}

function ratingBin(value: number) {
  return Math.min(9, Math.max(0, Math.ceil(value * 2) - 1))
}

function releaseYearOf(game: WrappedGameRow | undefined) {
  if (!game?.releaseDate) return null
  return new Date(game.releaseDate * 1000).getUTCFullYear()
}

function trimReview(text: string) {
  const clean = text.trim()
  if (clean.length <= REVIEW_PREVIEW_LENGTH) return clean
  return `${clean.slice(0, REVIEW_PREVIEW_LENGTH).trimEnd()}…`
}

export interface WrappedInput {
  year: number
  played: WrappedPlayedRow[]
  games: WrappedGameRow[]
  ratings: { igdbId: number; value: number }[]
  reviews: { igdbId: number; text: string; createdAt: Date }[]
}

function capGames(all: WrappedGame[], cited: Set<number>): WrappedGame[] {
  if (all.length <= WRAPPED_MAX_GAMES) return all
  const must = all.filter(g => cited.has(g.igdbId))
  const rest = all.filter(g => !cited.has(g.igdbId))
  const kept = new Set(
    [...must, ...rest.slice(0, WRAPPED_MAX_GAMES - must.length)].map(
      g => g.igdbId
    )
  )
  return all.filter(g => kept.has(g.igdbId))
}

export function buildWrapped(input: WrappedInput): Wrapped | null {
  const { year, played } = input
  if (!played.length) return null

  const gameById = new Map(input.games.map(g => [g.igdbId, g]))
  const ratingById = new Map(input.ratings.map(r => [r.igdbId, r.value]))

  const all: WrappedGame[] = played.map(p => {
    const cached = gameById.get(p.igdbId)
    const groups = new Set<WrappedPlatformGroup>()
    for (const platform of p.platforms) {
      groups.add(PLATFORM_GROUP[platform] ?? 'OTHER')
    }
    return {
      igdbId: p.igdbId,
      slug: cached?.slug ?? null,
      name: cached?.name ?? 'Jogo sem nome',
      coverUrl: cached?.coverUrl ?? null,
      completedAt: completionDay(p.completedAt),
      hours: p.hours,
      rating: ratingById.get(p.igdbId) ?? null,
      releaseYear: releaseYearOf(cached),
      genres: (cached?.genres ?? []).map(genreToPt),
      platforms: [...groups]
    }
  })

  const total = all.length

  const months = Array<number>(12).fill(0)
  for (const g of all) months[Number(g.completedAt.slice(5, 7)) - 1]++

  const withHours = all.filter(g => g.hours != null && g.hours > 0)
  const hoursTotal = withHours.reduce((sum, g) => sum + (g.hours as number), 0)
  const hourBins = Array<number>(HOUR_BIN_LIMITS.length + 1).fill(0)
  for (const g of withHours) hourBins[hourBin(g.hours as number)]++
  const giantGame = withHours.reduce<WrappedGame | null>(
    (best, g) =>
      !best || (g.hours as number) > (best.hours as number) ? g : best,
    null
  )

  const byGenre = new Map<string, { count: number; igdbId: number }>()
  for (const g of all) {
    for (const name of new Set(g.genres)) {
      const entry = byGenre.get(name)
      if (entry) entry.count++
      else byGenre.set(name, { count: 1, igdbId: g.igdbId })
    }
  }
  const genres = [...byGenre.entries()]
    .map(([name, v]) => ({ name, ...v }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'pt-BR'))
    .slice(0, 5)

  const known = all.filter(g => g.releaseYear != null)
  const byAge = [...known].sort(
    (a, b) => (a.releaseYear as number) - (b.releaseYear as number)
  )
  const releases = {
    thisYear: known.filter(g => g.releaseYear === year).length,
    previousYear: known.filter(g => g.releaseYear === year - 1).length,
    older: known.filter(g => (g.releaseYear as number) < year - 1).length,
    oldestIgdbId: byAge[0]?.igdbId ?? null,
    newestIgdbId: byAge[byAge.length - 1]?.igdbId ?? null
  }

  const rated = all.filter(g => g.rating != null)
  const ratingBins = Array<number>(10).fill(0)
  for (const g of rated) ratingBins[ratingBin(g.rating as number)]++
  const topRated = [...rated]
    .sort(
      (a, b) =>
        (b.rating as number) - (a.rating as number) ||
        (b.hours ?? 0) - (a.hours ?? 0)
    )
    .slice(0, 6)
    .map(g => g.igdbId)

  const playedIds = new Set(all.map(g => g.igdbId))
  const reviewsForGames = input.reviews.filter(r => playedIds.has(r.igdbId))
  const featured = [...reviewsForGames].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime()
  )[0]
  const review = featured
    ? {
        count: reviewsForGames.length,
        igdbId: featured.igdbId,
        text: trimReview(featured.text)
      }
    : null

  const byPlatform = new Map<WrappedPlatformGroup, number>()
  for (const g of all) {
    for (const group of g.platforms) {
      byPlatform.set(group, (byPlatform.get(group) ?? 0) + 1)
    }
  }
  const platforms = [...byPlatform.entries()]
    .map(([group, count]) => ({ group, count }))
    .sort((a, b) => b.count - a.count || a.group.localeCompare(b.group))

  const cited = new Set<number>([all[0].igdbId, all[all.length - 1].igdbId])
  for (const id of [
    giantGame?.igdbId,
    releases.oldestIgdbId,
    releases.newestIgdbId,
    review?.igdbId,
    ...topRated,
    ...genres.map(g => g.igdbId)
  ]) {
    if (id != null) cited.add(id)
  }

  const screens: WrappedScreen[] = ['intro', 'abertura']
  if (total >= 2) screens.push('primeiro-ultimo')
  if (total >= 3) screens.push('mes-a-mes')
  if (total >= 3 && withHours.length >= 3) screens.push('tempo')
  if (total >= 3 && giantGame) screens.push('gigante')
  if (total >= 3 && genres[0] && genres[0].count >= 2) screens.push('generos')
  if (total >= 3) screens.push('novos-antigos')
  if (rated.length >= 3) screens.push('notas')
  if (total >= 3 && review) screens.push('analises')
  if (total >= 3 && platforms.length >= 2) screens.push('plataformas')
  if (total >= 3) screens.push('todos')
  screens.push('compartilhar')

  return {
    year,
    total,
    screens,
    games: capGames(all, cited),
    first: all[0],
    last: all[all.length - 1],
    months,
    hours: {
      total: round1(hoursTotal),
      gamesWithHours: withHours.length,
      bins: hourBins,
      giant: giantGame
        ? {
            igdbId: giantGame.igdbId,
            hours: round1(giantGame.hours as number),
            percent: Math.max(
              1,
              Math.round(((giantGame.hours as number) / hoursTotal) * 100)
            )
          }
        : null
    },
    genres,
    releases,
    ratings: {
      count: rated.length,
      average: rated.length
        ? round1(
            rated.reduce((s, g) => s + (g.rating as number), 0) / rated.length
          )
        : null,
      bins: ratingBins,
      top: topRated
    },
    review,
    platforms
  }
}

export class WrappedService {
  constructor(
    private repository = new WrappedRepository(),
    private now: () => Date = () => new Date(),
    private snapshots: Pick<
      WrappedSnapshotRepository,
      'find'
    > = new WrappedSnapshotRepository()
  ) {}

  async get(userId: string, year: number): Promise<Wrapped> {
    const currentYear = Number(brasiliaDay(this.now()).slice(0, 4))
    if (year < WRAPPED_FIRST_YEAR || year > currentYear) {
      throw new ClientError('Retrospectiva não encontrada.', 404)
    }

    const frozen = await this.snapshots.find(userId, year)
    if (frozen) return frozen as unknown as Wrapped

    return this.compute(userId, year)
  }

  /** Calcula na hora, sem olhar o snapshot (é o que o snapshot guarda). */
  async compute(userId: string, year: number): Promise<Wrapped> {
    const { from, to } = yearRange(year)
    const rows = await this.repository.playedBetween(userId, from, to)
    const played = rows
      .map(row => ({ row, day: completionDay(row.completedAt) }))
      .filter(({ day }) => day.startsWith(`${year}-`))
      .sort((a, b) => a.day.localeCompare(b.day))
      .map(({ row }) => row)
    const ids = played.map(p => p.igdbId)

    const [games, ratings, reviews] = await Promise.all([
      this.repository.games(ids),
      this.repository.ratings(userId, ids),
      this.repository.reviews(userId, ids)
    ])

    const result = buildWrapped({ year, played, games, ratings, reviews })
    if (!result) throw new ClientError('Retrospectiva não encontrada.', 404)
    return result
  }
}
