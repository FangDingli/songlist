import { UID_RE } from '@songlist/shared'
import { z } from 'zod'

export const uidSchema = z.string().trim().regex(UID_RE, 'UID 必须是 1-20 位数字')

export const loginSchema = z.object({
  uid: uidSchema,
  password: z.string().min(1, '请输入密码').max(128),
})

export const passwordSchema = z.object({
  currentPassword: z.string().min(1, '请输入当前密码').max(128),
  newPassword: z.string().min(10, '新密码至少 10 个字符').max(128),
})

export type LoginInput = z.infer<typeof loginSchema>
export type PasswordChangeInput = z.infer<typeof passwordSchema>
