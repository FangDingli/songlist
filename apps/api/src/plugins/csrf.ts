import { timingSafeEqual } from 'node:crypto'
import type { Env } from '../env'
import { CSRF_COOKIE_NAME, parseCookies } from '../lib/cookies'
import { AppError } from '../lib/errors'

const WRITE_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE'])

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a)
  const bufB = Buffer.from(b)
  if (bufA.length !== bufB.length) return false
  return timingSafeEqual(bufA, bufB)
}

function normalizeOrigin(origin: string): string {
  return origin.trim().replace(/\/+$/, '').toLowerCase()
}

/**
 * 校验写请求的 Origin / Sec-Fetch-Site 与双提交 + 会话绑定 CSRF 令牌。
 * POST /api/auth/login 登录前尚无会话，允许传 skipCsrfToken=true 豁免 token 校验，但仍强制校 Origin。
 */
export function assertWriteCsrf(params: {
  request: Request
  env: Env
  sessionCsrfToken?: string
  skipCsrfToken?: boolean
}): void {
  const { request, env, sessionCsrfToken, skipCsrfToken = false } = params
  if (!WRITE_METHODS.has(request.method.toUpperCase())) return

  const origin = request.headers.get('origin')
  const secFetchSite = request.headers.get('sec-fetch-site')?.trim().toLowerCase()
  const allowedOrigin = normalizeOrigin(env.APP_ORIGIN)

  if (origin) {
    if (normalizeOrigin(origin) !== allowedOrigin) {
      throw new AppError('FORBIDDEN', 403, '非法请求来源（Origin 不匹配）')
    }
  } else if (secFetchSite) {
    if (secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
      throw new AppError('FORBIDDEN', 403, '非法跨站请求（Sec-Fetch-Site 不允许）')
    }
  } else {
    throw new AppError('FORBIDDEN', 403, '缺少请求来源头（Origin / Sec-Fetch-Site）')
  }

  if (skipCsrfToken) return

  const headerToken = request.headers.get('x-csrf-token')?.trim() ?? ''
  const cookies = parseCookies(request.headers.get('cookie'))
  const cookieToken = cookies[CSRF_COOKIE_NAME]?.trim() ?? ''

  if (
    !headerToken
    || !cookieToken
    || !sessionCsrfToken
    || !safeEqual(headerToken, cookieToken)
    || !safeEqual(headerToken, sessionCsrfToken)
  ) {
    throw new AppError('FORBIDDEN', 403, 'CSRF 校验失败，请刷新页面后重试')
  }
}
