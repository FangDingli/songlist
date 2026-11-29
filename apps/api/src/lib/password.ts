import { randomBytes } from 'node:crypto'
import { AppError } from './errors'

const WEAK_PASSWORDS = new Set([
  '12345678',
  '00000000',
  '11111111',
  'password',
  'qwertyui',
  'admin123',
  '123456789',
  '1234567890',
  '0123456789',
  '12345678901',
  '123456789012',
  'password123',
  'password1234',
  'qwertyuiop',
  'qwerty123456',
  'admin123456',
  'songlist123',
  '1111111111',
  '0000000000',
])

// 避开易混淆字符（0/O、1/l/I），方便管理员线下口头或文字告知初始密码
const INITIAL_PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'

/** 生成 12 位随机初始密码 */
export function generateInitialPassword(length = 12): string {
  const bytes = randomBytes(length)
  let out = ''
  for (let i = 0; i < length; i++) {
    out += INITIAL_PASSWORD_ALPHABET[bytes[i]! % INITIAL_PASSWORD_ALPHABET.length]
  }
  return out
}

/** 校验新密码强度：8-128 字符、不能等于 UID、不能与旧密码相同、拒绝常见弱密码 */
export function assertStrongPassword(
  newPassword: string,
  opts: { uid: string; currentPassword?: string },
): void {
  if (newPassword.length < 8 || newPassword.length > 128) {
    throw new AppError('VALIDATION_ERROR', 400, '密码长度需在 8 到 128 个字符之间', {
      field: 'newPassword',
    })
  }
  if (newPassword === opts.uid) {
    throw new AppError('VALIDATION_ERROR', 400, '密码不能与 B 站 UID 相同', {
      field: 'newPassword',
    })
  }
  if (opts.currentPassword !== undefined && newPassword === opts.currentPassword) {
    throw new AppError('VALIDATION_ERROR', 400, '新密码不能与当前密码相同', {
      field: 'newPassword',
    })
  }
  if (WEAK_PASSWORDS.has(newPassword.toLowerCase())) {
    throw new AppError('VALIDATION_ERROR', 400, '密码过于简单，请更换更强的密码', {
      field: 'newPassword',
    })
  }
}

/** 使用 Bun 内置 argon2id 计算密码哈希 */
export async function hashPassword(plain: string): Promise<string> {
  return Bun.password.hash(plain, { algorithm: 'argon2id' })
}

/** 校验明文密码与 argon2id 哈希 */
export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return Bun.password.verify(plain, hash)
}
