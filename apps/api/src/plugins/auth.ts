import { normalizeId } from '@songlist/shared'
import { and, eq, gt, isNull } from 'drizzle-orm'
import type { AppDb } from '../db/client'
import {
  accounts,
  sessions,
  streamers,
  type AccountRow,
  type SessionRow,
  type StreamerRow,
} from '../db/schema'
import type { Env } from '../env'
import { CSRF_COOKIE_NAME, getSessionCookieName, parseCookies } from '../lib/cookies'
import { AppError } from '../lib/errors'
import { sha256 } from '../lib/hash'
import { nowIso } from '../lib/time'
import { assertWriteCsrf } from './csrf'
import type { RateLimiter } from './rate-limit'

export interface AuthContext {
  account: AccountRow
  session: SessionRow
  csrfCookieMissing: boolean
}

/** 从请求 Cookie 解析有效会话与账号；无有效会话返回 null */
export function resolveSession(
  db: AppDb,
  request: Request,
  cookieSecure: boolean,
): AuthContext | null {
  const cookies = parseCookies(request.headers.get('cookie'))
  const token = cookies[getSessionCookieName(cookieSecure)]?.trim()
  if (!token) return null

  const tokenHash = sha256(token)
  const now = nowIso()

  const row = db
    .select({
      session: sessions,
      account: accounts,
    })
    .from(sessions)
    .innerJoin(accounts, eq(sessions.accountId, accounts.id))
    .where(
      and(
        eq(sessions.tokenHash, tokenHash),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, now),
      ),
    )
    .get()

  if (!row) return null

  return {
    account: row.account,
    session: row.session,
    csrfCookieMissing: !cookies[CSRF_COOKIE_NAME],
  }
}

export interface GuardOptions {
  /** 仅 /api/auth/me、/api/auth/password、/api/auth/logout 放行首登强制改密态 */
  allowMustChangePassword?: boolean
  /** 写请求是否计入普通写限流（默认 true） */
  rateLimitWrite?: boolean
}

/** 校验已登录、未禁用、首登改密拦截及写请求 CSRF */
export function requireAuth(
  deps: { db: AppDb; env: Env; rateLimiter: RateLimiter },
  request: Request,
  opts: GuardOptions = {},
): AuthContext {
  const ctx = resolveSession(deps.db, request, deps.env.COOKIE_SECURE)
  if (!ctx) {
    throw new AppError('UNAUTHORIZED', 401, '未登录或会话已过期')
  }
  if (ctx.account.status !== 'active') {
    throw new AppError('ACCOUNT_DISABLED', 403, '账号已禁用，请联系管理员')
  }
  if (!opts.allowMustChangePassword && ctx.account.mustChangePassword === 1) {
    throw new AppError('PASSWORD_CHANGE_REQUIRED', 403, '首次登录请先修改密码')
  }

  assertWriteCsrf({
    request,
    env: deps.env,
    sessionCsrfToken: ctx.session.csrfToken,
  })

  if (
    opts.rateLimitWrite !== false
    && ['POST', 'PATCH', 'PUT', 'DELETE'].includes(request.method.toUpperCase())
  ) {
    deps.rateLimiter.write(ctx.account.id)
  }

  return ctx
}

/** 要求当前会话必须是管理员 */
export function requireAdmin(
  deps: { db: AppDb; env: Env; rateLimiter: RateLimiter },
  request: Request,
  opts: GuardOptions = {},
): AuthContext {
  const ctx = requireAuth(deps, request, opts)
  if (ctx.account.role !== 'admin') {
    throw new AppError('FORBIDDEN', 403, '仅管理员可执行此操作')
  }
  return ctx
}

/**
 * 校验当前账号对指定主播的访问权限：
 * - 普通账号只能访问自己 account_id 绑定的主播，访问其他或不存在的 id 统一返回 403（防 IDOR 探测）
 * - 管理员可访问任意已存在主播，不存在返回 404
 */
export function requireStreamerAccess(
  deps: { db: AppDb; env: Env; rateLimiter: RateLimiter },
  request: Request,
  rawStreamerId: string,
  opts: GuardOptions = {},
): AuthContext & { streamer: StreamerRow } {
  const ctx = requireAuth(deps, request, opts)
  const streamerId = normalizeId(rawStreamerId)
  const streamer = deps.db.select().from(streamers).where(eq(streamers.id, streamerId)).get()

  if (ctx.account.role === 'admin') {
    if (!streamer) {
      throw new AppError('NOT_FOUND', 404, '主播不存在')
    }
    return { ...ctx, streamer }
  }

  if (!streamer || streamer.accountId !== ctx.account.id) {
    throw new AppError('FORBIDDEN', 403, '无权访问该主播数据')
  }
  return { ...ctx, streamer }
}
