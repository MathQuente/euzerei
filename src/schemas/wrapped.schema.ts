import z from 'zod'

const PlatformGroup = z.enum(['PC', 'PLAYSTATION', 'XBOX', 'NINTENDO', 'OTHER'])

export const WrappedParamsSchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100)
})

const WrappedGameSchema = z.object({
  igdbId: z.number().int(),
  slug: z.string().nullable(),
  name: z.string(),
  coverUrl: z.string().nullable(),
  completedAt: z.string(),
  hours: z.number().nullable(),
  rating: z.number().nullable(),
  releaseYear: z.number().int().nullable(),
  genres: z.array(z.string()),
  platforms: z.array(PlatformGroup)
})

export const WrappedResponseSchema = z.object({
  year: z.number().int(),
  total: z.number().int(),
  screens: z.array(
    z.enum([
      'intro',
      'abertura',
      'primeiro-ultimo',
      'mes-a-mes',
      'tempo',
      'gigante',
      'generos',
      'novos-antigos',
      'notas',
      'analises',
      'plataformas',
      'todos',
      'compartilhar'
    ])
  ),
  games: z.array(WrappedGameSchema),
  first: WrappedGameSchema,
  last: WrappedGameSchema,
  months: z.array(z.number().int()).length(12),
  hours: z.object({
    total: z.number(),
    gamesWithHours: z.number().int(),
    bins: z.array(z.number().int()).length(5),
    giant: z
      .object({
        igdbId: z.number().int(),
        hours: z.number(),
        percent: z.number().int()
      })
      .nullable()
  }),
  genres: z.array(
    z.object({
      name: z.string(),
      count: z.number().int(),
      igdbId: z.number().int()
    })
  ),
  releases: z.object({
    thisYear: z.number().int(),
    previousYear: z.number().int(),
    older: z.number().int(),
    oldestIgdbId: z.number().int().nullable(),
    newestIgdbId: z.number().int().nullable()
  }),
  ratings: z.object({
    count: z.number().int(),
    average: z.number().nullable(),
    bins: z.array(z.number().int()).length(10),
    top: z.array(z.number().int())
  }),
  review: z
    .object({
      count: z.number().int(),
      igdbId: z.number().int(),
      text: z.string()
    })
    .nullable(),
  platforms: z.array(
    z.object({ group: PlatformGroup, count: z.number().int() })
  )
})
