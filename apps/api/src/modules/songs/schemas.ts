import { z } from 'zod'
import { emptyToNull } from '../streamers/schemas'

export const songListQuerySchema = z.object({
  keyword: z.string().trim().max(100).optional(),
  tag: z.string().trim().max(100).optional(),
  tagKind: z.enum(['language', 'genre', 'paid', 'free']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
  all: z.preprocess(v => v === true || v === 'true' || v === '1', z.boolean()).default(false),
  includeDeleted: z.preprocess(v => v === true || v === 'true' || v === '1', z.boolean()).default(false)
})

export const songLookupQuerySchema = z.object({
  title: z.string().trim().min(1, '歌名不能为空').max(200)
})

export const songCreateSchema = z.object({
  title: z.string().trim().min(1, '歌名不能为空').max(200),
  singer: z.string().trim().max(500).optional(),
  lang: z.string().trim().max(100).optional(),
  genre: z.string().trim().max(200).optional(),
  sc: emptyToNull(z.string().trim().max(32).nullable()).optional(),
  paid: emptyToNull(z.string().trim().max(200).nullable()).optional(),
  remark: emptyToNull(z.string().trim().max(1000).nullable()).optional(),
  video: emptyToNull(z.string().trim().max(200).nullable()).optional()
})

export const songPatchSchema = songCreateSchema.partial()

export const reorderSchema = z.object({
  orderedIds: z.array(z.number().int().positive()).min(1, '排序列表不能为空')
})

export type SongListQuery = z.infer<typeof songListQuerySchema>
export type SongLookupQuery = z.infer<typeof songLookupQuerySchema>
export type SongCreateInput = z.infer<typeof songCreateSchema>
export type SongPatchInput = z.infer<typeof songPatchSchema>
export type ReorderInput = z.infer<typeof reorderSchema>
