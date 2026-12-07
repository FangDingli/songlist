import { HEX_COLOR_RE } from '@songlist/shared'
import { z } from 'zod'

/** 表单清空可选字段常传空串 ""，统一转为 null 避免触发 url/regex 校验失败 */
export const emptyToNull = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess(v => (typeof v === 'string' && v.trim() === '' ? null : v), schema)

export const streamerPatchSchema = z.object({
  title: z.string().trim().min(1, '标题不能为空').max(100).optional(),
  subtitle: emptyToNull(z.string().trim().max(200).nullable()).optional(),
  avatar: emptyToNull(z.string().trim().url('头像地址格式非法').max(1000).nullable()).optional(),
  avatarManual: z.boolean().optional(),
  avatarLinkTarget: z.enum(['live', 'profile']).optional(),
  mobileCols: z.union([z.literal(1), z.literal(2)]).optional(),
  orderTemplate: emptyToNull(z.string().trim().max(200).nullable()).optional(),
  emptyFieldText: emptyToNull(z.string().trim().max(20, '空白占位文案最多 20 个字').nullable()).optional(),
  liveroomId: emptyToNull(z.string().trim().max(32).nullable()).optional(),
  favicon: emptyToNull(z.string().trim().max(1000).nullable()).optional(),
  theme: emptyToNull(z.string().trim().regex(HEX_COLOR_RE, '主题色格式必须为 hex').nullable()).optional(),
  themeForced: z.boolean().optional(),
  aliases: z.array(z.string().trim().min(1).max(32)).max(20).optional()
})

export type StreamerPatchInput = z.infer<typeof streamerPatchSchema>
