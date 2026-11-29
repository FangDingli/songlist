import { createHash, randomBytes } from 'node:crypto'

/** 计算字符串或字节数组的 SHA-256 十六进制摘要 */
export function sha256(input: string | Uint8Array): string {
  const hash = createHash('sha256')
  hash.update(input)
  return hash.digest('hex')
}

/** 计算文件内容 SHA-256（用于背景图内容哈希） */
export async function sha256File(filePath: string): Promise<string> {
  const bytes = new Uint8Array(await Bun.file(filePath).arrayBuffer())
  return sha256(bytes)
}

/** 生成 URL-safe 随机令牌（默认 32 字节） */
export function randomToken(byteLength = 32): string {
  return randomBytes(byteLength).toString('base64url')
}

/**
 * 规范化 JSON 序列化：对象键按字典序递归排序，
 * 避免键顺序差异导致发布前歌曲快照 hash 抖动。
 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`
  }
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`
}
