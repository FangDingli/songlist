export const CSRF_COOKIE_NAME = 'songlist_csrf'

/** 生产（COOKIE_SECURE=true）使用 __Host- 前缀防止子域覆盖 */
export function getSessionCookieName(cookieSecure: boolean): string {
  return cookieSecure ? '__Host-songlist_session' : 'songlist_session'
}

/** 解析 Cookie 请求头为键值表 */
export function parseCookies(header: string | null): Record<string, string> {
  if (!header) return {}
  const result: Record<string, string> = {}
  for (const part of header.split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    const key = part.slice(0, idx).trim()
    const rawVal = part.slice(idx + 1).trim()
    try {
      result[key] = decodeURIComponent(rawVal)
    } catch {
      result[key] = rawVal
    }
  }
  return result
}

export interface CookieOptions {
  httpOnly?: boolean
  secure?: boolean
  sameSite?: 'Lax' | 'Strict' | 'None'
  path?: string
  maxAge?: number
}

export function serializeCookie(name: string, value: string, opts: CookieOptions = {}): string {
  const parts = [`${name}=${encodeURIComponent(value)}`]
  parts.push(`Path=${opts.path ?? '/'}`)
  if (opts.maxAge !== undefined) parts.push(`Max-Age=${Math.max(0, Math.floor(opts.maxAge))}`)
  if (opts.httpOnly) parts.push('HttpOnly')
  if (opts.secure) parts.push('Secure')
  parts.push(`SameSite=${opts.sameSite ?? 'Lax'}`)
  return parts.join('; ')
}

export function buildSessionSetCookies(params: {
  sessionToken: string
  csrfToken: string
  cookieSecure: boolean
  maxAgeSeconds: number
}): string[] {
  return [
    serializeCookie(getSessionCookieName(params.cookieSecure), params.sessionToken, {
      httpOnly: true,
      secure: params.cookieSecure,
      sameSite: 'Lax',
      path: '/',
      maxAge: params.maxAgeSeconds,
    }),
    serializeCookie(CSRF_COOKIE_NAME, params.csrfToken, {
      httpOnly: false,
      secure: params.cookieSecure,
      sameSite: 'Lax',
      path: '/',
      maxAge: params.maxAgeSeconds,
    }),
  ]
}

export function buildClearSessionCookies(cookieSecure: boolean): string[] {
  return [
    serializeCookie(getSessionCookieName(cookieSecure), '', {
      httpOnly: true,
      secure: cookieSecure,
      sameSite: 'Lax',
      path: '/',
      maxAge: 0,
    }),
    serializeCookie(CSRF_COOKIE_NAME, '', {
      httpOnly: false,
      secure: cookieSecure,
      sameSite: 'Lax',
      path: '/',
      maxAge: 0,
    }),
  ]
}
