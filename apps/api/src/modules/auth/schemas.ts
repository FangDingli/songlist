import { UID_RE } from '@songlist/shared'
import { z } from 'zod'

export const uidSchema = z.string().trim().regex(UID_RE, 'UID 必须是 1-20 位数字')

/**
 * 登录支持三种标识：
 * 1. 主播 ID（如 shio，大小写不敏感）
 * 2. B 站 UID（纯数字）
 * 3. 管理员用户名 admin（大小写不敏感）
 * 同时兼容旧字段名 uid，避免破坏已有脚本或测试。
 */
export const loginSchema = z
  .object({
    identifier: z.string().trim().min(1, '请输入登录账号').max(64).optional(),
    uid: z.string().trim().min(1).max(64).optional(),
    password: z.string().min(1, '请输入密码').max(128),
  })
  .refine((v) => Boolean(v.identifier || v.uid), {
    message: '请输入主播 ID、B 站 UID 或管理员账号',
    path: ['identifier'],
  })

export const passwordSchema = z.object({
  currentPassword: z.string().min(1, '请输入当前密码').max(128),
  newPassword: z.string().min(8, '新密码至少 8 个字符').max(128),
})

export type LoginInput = z.infer<typeof loginSchema>
export type PasswordChangeInput = z.infer<typeof passwordSchema>
