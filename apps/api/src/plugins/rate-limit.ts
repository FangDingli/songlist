import { AppError } from '../lib/errors'

const MINUTE_MS = 60_000
const HOUR_MS = 3_600_000

/**
 * 进程内滑动窗口限流器（单实例部署足够，测试可独立实例化避免串味）。
 */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>()

  check(key: string, limit: number, windowMs: number, message = '操作太频繁，请稍后再试'): void {
    const now = Date.now()
    const cutoff = now - windowMs
    const list = (this.hits.get(key) ?? []).filter((ts) => ts > cutoff)
    if (list.length >= limit) {
      this.hits.set(key, list)
      throw new AppError('RATE_LIMITED', 429, message)
    }
    list.push(now)
    this.hits.set(key, list)
  }

  login(ip: string, uid: string): void {
    const key = `login:${ip}:${uid}`
    this.check(`${key}:m`, 5, MINUTE_MS, '登录尝试过于频繁，请 1 分钟后再试')
    this.check(`${key}:h`, 20, HOUR_MS, '登录尝试次数过多，请稍后再试')
  }

  write(accountId: number): void {
    this.check(`write:${accountId}`, 120, MINUTE_MS)
  }

  uploadBackground(accountId: number): void {
    this.check(`bg:${accountId}`, 10, MINUTE_MS, '上传过于频繁，请稍后再试')
  }

  publish(streamerId: string): void {
    this.check(`publish:${streamerId}`, 10, MINUTE_MS, '发布过于频繁，请稍后再试')
  }

  importCreate(streamerId: string): void {
    this.check(`import:create:${streamerId}`, 5, MINUTE_MS, '导入过于频繁，请稍后再试')
  }

  importApply(streamerId: string): void {
    this.check(`import:apply:${streamerId}`, 2, MINUTE_MS, '导入应用过于频繁，请稍后再试')
  }

  reset(): void {
    this.hits.clear()
  }
}

/** 根据 TRUST_PROXY 提取客户端真实 IP（反代后优先 CF-Connecting-IP / X-Real-IP） */
export function extractClientIp(request: Request, trustProxy: boolean): string {
  if (trustProxy) {
    const cfIp = request.headers.get('cf-connecting-ip')?.trim()
    if (cfIp) return cfIp
    const realIp = request.headers.get('x-real-ip')?.trim()
    if (realIp) return realIp
    const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    if (forwarded) return forwarded
  }
  return '127.0.0.1'
}
