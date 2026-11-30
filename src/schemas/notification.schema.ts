import z from 'zod'

export const NotificationListQuerySchema = z.object({
  cursor: z.uuid().optional()
})

export const MarkReadBodySchema = z.union([
  z.strictObject({ ids: z.array(z.uuid()).min(1).max(50) }),
  z.strictObject({ before: z.iso.datetime() })
])

export const NotificationListResponseSchema = z.object({
  items: z.array(
    z.object({
      id: z.uuid(),
      type: z.string(),
      createdAt: z.string(),
      read: z.boolean(),
      data: z.record(z.string(), z.unknown()),
      actor: z
        .object({
          id: z.uuid(),
          userName: z.string().nullable(),
          profilePicture: z.string().nullable()
        })
        .nullable()
    })
  ),
  nextCursor: z.uuid().nullable()
})

export const UnreadCountResponseSchema = z.object({
  count: z.number()
})

export const MarkReadResponseSchema = z.void()
