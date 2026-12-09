import { AUDIT_ACTIONS, isValidStreamerId, normalizeId } from '@songlist/shared'
import { z } from 'zod'
import { uidSchema } from '../auth/schemas'
import { emptyToNull } from '../streamers/schemas'

export const adminAccountsQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50)
})

export const createStreamerBodySchema = z.object({
  id: z
    .string()
    .trim()
    .transform(normalizeId)
    .refine(isValidStreamerId, '主播 id 必须为小写字母/数字/连字符且不能为保留词'),
  uid: uidSchema,
  title: z.string().trim().min(1, '标题不能为空').max(100),
  liveroomId: emptyToNull(z.string().trim().max(32).nullable()).optional(),
  password: z.string().min(8, '密码至少 8 位').max(128).optional()
})

export const createAdminAccountBodySchema = z.object({
  uid: uidSchema,
  password: z.string().min(8, '密码至少 8 位').max(128).optional()
})

export const patchAccountBodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('reset_password') }),
  z.object({ action: z.literal('disable'), unpublish: z.boolean().optional() }),
  z.object({ action: z.literal('enable') }),
  z.object({ action: z.literal('change_uid'), uid: uidSchema }),
  z.object({ action: z.literal('change_liveroom'), liveroomId: emptyToNull(z.string().trim().max(32).nullable()) })
])

export const streamersOrderBodySchema = z.object({
  ids: z.array(z.string().trim().min(1).max(32)).min(1, '排序列表不能为空')
})

export const auditQuerySchema = z.object({
  action: z.enum(AUDIT_ACTIONS).optional(),
  from: z.string().trim().optional(),
  to: z.string().trim().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50)
})

export type AdminAccountsQuery = z.infer<typeof adminAccountsQuerySchema>
export type CreateStreamerBody = z.infer<typeof createStreamerBodySchema>
export type CreateAdminAccountBody = z.infer<typeof createAdminAccountBodySchema>
export type PatchAccountBody = z.infer<typeof patchAccountBodySchema>
export type StreamersOrderBody = z.infer<typeof streamersOrderBodySchema>
export type AuditQuery = z.infer<typeof auditQuerySchema>
