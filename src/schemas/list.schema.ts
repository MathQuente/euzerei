import z from 'zod'
import {
  LIST_DESCRIPTION_MAX,
  LIST_NOTE_MAX,
  LIST_TITLE_MAX,
  MAX_LIST_ITEMS
} from '../utils/game-list'

const igdbId = z.coerce.number().int().positive().max(2147483647)
const title = z.string().trim().min(1).max(LIST_TITLE_MAX)
const description = z
  .string()
  .trim()
  .max(LIST_DESCRIPTION_MAX)
  .nullable()
  .transform(value => value || null)
const note = z
  .string()
  .trim()
  .max(LIST_NOTE_MAX)
  .nullable()
  .transform(value => value || null)
const visibility = z.enum(['PUBLIC', 'PRIVATE'])

export const ListParamsSchema = z.object({ listId: z.uuid() })
export const ListItemParamsSchema = z.object({ listId: z.uuid(), igdbId })
export const UserListsParamsSchema = z.object({
  userId: z.string().min(1).max(64)
})

export const PageQuerySchema = z.object({
  pageIndex: z.coerce.number().int().min(0).max(1000).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(24)
})
export const MyListsQuerySchema = PageQuerySchema.extend({
  igdbId: igdbId.optional()
})

export const CreateListBodySchema = z.object({
  title,
  description: description.default(null),
  ranked: z.boolean().default(false),
  visibility: visibility.default('PUBLIC')
})

export const SaveListBodySchema = z.object({
  version: z.number().int().positive(),
  title,
  description,
  ranked: z.boolean(),
  visibility,
  items: z.array(z.object({ igdbId, note })).max(MAX_LIST_ITEMS)
})

export const AddListItemBodySchema = z.object({ igdbId })

export const CreateListResponseSchema = z.object({ id: z.uuid() })

export const ListsResponseSchema = z.object({
  total: z.number(),
  lists: z.array(
    z.object({
      id: z.uuid(),
      title: z.string(),
      ranked: z.boolean(),
      visibility,
      gamesAmount: z.number(),
      likesAmount: z.number(),
      hidden: z.boolean().optional(),
      covers: z.array(z.string().nullable()),
      updatedAt: z.string(),
      containsGame: z.boolean().optional()
    })
  )
})

export const ListResponseSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  description: z.string().nullable(),
  ranked: z.boolean(),
  visibility,
  version: z.number(),
  updatedAt: z.string(),
  isOwner: z.boolean(),
  owner: z.object({ id: z.uuid(), userName: z.string().nullable() }),
  likesAmount: z.number(),
  likedByMe: z.boolean(),
  reportedByMe: z.boolean(),
  hidden: z.boolean(),
  clonedFrom: z
    .object({ listId: z.uuid(), userName: z.string().nullable() })
    .nullable(),
  items: z.array(
    z.object({
      igdbId: z.number(),
      name: z.string(),
      slug: z.string().nullable(),
      coverUrl: z.string().nullable(),
      note: z.string().nullable(),
      rating: z.number().nullable()
    })
  ),
  playedIds: z.array(z.number()).nullable()
})

export const EmptyResponseSchema = z.void()
