import { z } from 'zod'

export const ANNOUNCEMENT_LEVELS = ['info', 'warning', 'success'] as const
export type AnnouncementLevel = (typeof ANNOUNCEMENT_LEVELS)[number]

export const ANNOUNCEMENT_STATUSES = ['draft', 'published'] as const
export type AnnouncementStatus = (typeof ANNOUNCEMENT_STATUSES)[number]

export const adminAnnouncementsQuerySchema = z.object({
  status: z.enum(['all', 'draft', 'published']).default('all')
})

export const createAnnouncementBodySchema = z.object({
  title: z.string().trim().min(1, '公告标题不能为空').max(120, '公告标题最多 120 字'),
  content: z.string().trim().min(1, '公告内容不能为空').max(4000, '公告内容最多 4000 字'),
  level: z.enum(ANNOUNCEMENT_LEVELS).default('info'),
  pinned: z.boolean().default(false),
  publishNow: z.boolean().default(false)
})

export const patchAnnouncementBodySchema = z
  .object({
    title: z.string().trim().min(1, '公告标题不能为空').max(120, '公告标题最多 120 字').optional(),
    content: z.string().trim().min(1, '公告内容不能为空').max(4000, '公告内容最多 4000 字').optional(),
    level: z.enum(ANNOUNCEMENT_LEVELS).optional(),
    pinned: z.boolean().optional(),
    status: z.enum(ANNOUNCEMENT_STATUSES).optional()
  })
  .refine(v => Object.values(v).some(val => val !== undefined), '至少需要提供一项要更新的字段')

export type AdminAnnouncementsQuery = z.infer<typeof adminAnnouncementsQuerySchema>
export type CreateAnnouncementBody = z.infer<typeof createAnnouncementBodySchema>
export type PatchAnnouncementBody = z.infer<typeof patchAnnouncementBodySchema>
