import { normalizeId, UID_RE } from '@songlist/shared'
import { and, asc, eq, isNull, ne, sql } from 'drizzle-orm'
import type { AppDb } from '../../db/client'
import { accounts, sessions, streamers, type AccountRow } from '../../db/schema'
import type { AppDeps } from '../../deps'
import { buildClearSessionCookies, buildSessionSetCookies } from '../../lib/cookies'
import { AppError } from '../../lib/errors'
import { randomToken, sha256 } from '../../lib/hash'
import { assertStrongPassword, hashPassword, verifyPassword } from '../../lib/password'
import { addDaysIso, nowIso } from '../../lib/time'
import type { AuthContext } from '../../plugins/auth'
import { insertAudit } from '../audit/service'
import type { LoginInput, PasswordChangeInput } from './schemas'

export interface PublicAccount {
  id: number
  uid: string
  role: 'user' | 'admin'
  mustChangePassword: boolean
}

export interface AuthStreamerRef {
  id: string
  title: string
  dirty: boolean
}

export function toPublicAccount(account: AccountRow): PublicAccount {
  return {
    id: account.id,
    uid: account.uid,
    role: account.role as 'user' | 'admin',
    mustChangePassword: account.mustChangePassword === 1,
  }
}

export function listAccessibleStreamerRefs(db: AppDb, account: AccountRow): AuthStreamerRef[] {
  const baseQuery = db
    .select({
      id: streamers.id,
      title: streamers.title,
      dataRev: streamers.dataRev,
      publishedRev: streamers.publishedRev,
    })
    .from(streamers)

  const rows =
    account.role === 'admin'
      ? baseQuery
          .orderBy(sql`${streamers.displayOrder} IS NULL`, asc(streamers.displayOrder), asc(streamers.id))
          .all()
      : baseQuery.where(eq(streamers.accountId, account.id)).all()

  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    dirty: r.dataRev !== r.publishedRev,
  }))
}

/** 根据登录标识（admin / B 站 UID / 主播 ID）匹配候选账号 */
function findCandidateAccounts(db: AppDb, rawIdentifier: string): AccountRow[] {
  const lower = rawIdentifier.toLowerCase()

  // 1. 管理员别名 admin（admin 在保留词中，不会与任何主播 ID 冲突）
  if (lower === 'admin') {
    return db
      .select()
      .from(accounts)
      .where(eq(accounts.role, 'admin'))
      .orderBy(asc(accounts.id))
      .all()
  }

  // 2. 纯数字优先按 B 站 UID 匹配；若未命中再按主播 ID 兜底
  if (UID_RE.test(rawIdentifier)) {
    const byUid = db.select().from(accounts).where(eq(accounts.uid, rawIdentifier)).get()
    if (byUid) return [byUid]
  }

  // 3. 按主播 ID（小写 ASCII slug，大小写不敏感）反查归属账号
  const normId = normalizeId(rawIdentifier)
  const byStreamer = db
    .select({ account: accounts })
    .from(streamers)
    .innerJoin(accounts, eq(streamers.accountId, accounts.id))
    .where(eq(streamers.id, normId))
    .get()

  return byStreamer ? [byStreamer.account] : []
}

export async function loginAccount(
  deps: AppDeps,
  input: LoginInput,
  meta: { ip: string; userAgent: string | null },
): Promise<{
  account: PublicAccount
  streamers: AuthStreamerRef[]
  setCookies: string[]
}> {
  const rawIdentifier = (input.identifier ?? input.uid ?? '').trim()
  const rateLimitKey = rawIdentifier.toLowerCase()
  deps.rateLimiter.login(meta.ip, rateLimitKey)

  const candidates = findCandidateAccounts(deps.db, rawIdentifier)
  let matched: AccountRow | null = null
  for (const candidate of candidates) {
    if (await verifyPassword(input.password, candidate.passwordHash)) {
      matched = candidate
      break
    }
  }

  if (!matched) {
    const first = candidates[0] ?? null
    insertAudit(deps.db, {
      actorId: first?.id ?? null,
      actorRole: 'system',
      action: 'login_failed',
      targetType: 'account',
      targetId: first ? String(first.id) : rawIdentifier,
      detail: {
        identifier: rawIdentifier,
        uid: first?.uid ?? rawIdentifier,
        reason: candidates.length > 0 ? 'bad_password' : 'unknown_identifier',
      },
      ip: meta.ip,
    })
    throw new AppError('INVALID_CREDENTIALS', 401, '账号或密码错误')
  }

  if (matched.status !== 'active') {
    insertAudit(deps.db, {
      actorId: matched.id,
      actorRole: 'system',
      action: 'login_failed',
      targetType: 'account',
      targetId: String(matched.id),
      detail: { identifier: rawIdentifier, uid: matched.uid, reason: 'disabled' },
      ip: meta.ip,
    })
    throw new AppError('ACCOUNT_DISABLED', 403, '账号已禁用，请联系管理员')
  }

  const sessionToken = randomToken(32)
  const tokenHash = sha256(sessionToken)
  const csrfToken = randomToken(24)
  const now = nowIso()
  const expiresAt = addDaysIso(deps.env.SESSION_TTL_DAYS)

  deps.db.transaction((tx) => {
    tx.insert(sessions)
      .values({
        tokenHash,
        accountId: matched.id,
        csrfToken,
        expiresAt,
        createdAt: now,
        lastSeenAt: now,
        ip: meta.ip,
        userAgent: meta.userAgent,
      })
      .run()

    tx.update(accounts)
      .set({ lastLoginAt: now, updatedAt: now })
      .where(eq(accounts.id, matched.id))
      .run()
  })

  const setCookies = buildSessionSetCookies({
    sessionToken,
    csrfToken,
    cookieSecure: deps.env.COOKIE_SECURE,
    maxAgeSeconds: deps.env.SESSION_TTL_DAYS * 86400,
  })

  return {
    account: toPublicAccount(matched),
    streamers: listAccessibleStreamerRefs(deps.db, matched),
    setCookies,
  }
}

export function logoutAccount(deps: AppDeps, ctx: AuthContext): string[] {
  deps.db
    .update(sessions)
    .set({ revokedAt: nowIso() })
    .where(eq(sessions.tokenHash, ctx.session.tokenHash))
    .run()

  return buildClearSessionCookies(deps.env.COOKIE_SECURE)
}

export async function changeOwnPassword(
  deps: AppDeps,
  ctx: AuthContext,
  input: PasswordChangeInput,
  ip: string,
): Promise<void> {
  const currentOk = await verifyPassword(input.currentPassword, ctx.account.passwordHash)
  if (!currentOk) {
    throw new AppError('VALIDATION_ERROR', 400, '当前密码错误', {
      field: 'currentPassword',
    })
  }

  assertStrongPassword(input.newPassword, {
    uid: ctx.account.uid,
    currentPassword: input.currentPassword,
  })

  // 密码哈希属于异步耗时操作，必须在 SQLite 事务外完成
  const nextHash = await hashPassword(input.newPassword)
  const now = nowIso()

  deps.db.transaction((tx) => {
    tx.update(accounts)
      .set({
        passwordHash: nextHash,
        mustChangePassword: 0,
        updatedAt: now,
      })
      .where(eq(accounts.id, ctx.account.id))
      .run()

    // 吊销该账号除当前会话外的全部其他会话
    tx.update(sessions)
      .set({ revokedAt: now })
      .where(
        and(
          eq(sessions.accountId, ctx.account.id),
          ne(sessions.tokenHash, ctx.session.tokenHash),
          isNull(sessions.revokedAt),
        ),
      )
      .run()

    insertAudit(tx, {
      actorId: ctx.account.id,
      actorRole: ctx.account.role as 'user' | 'admin',
      action: 'password_changed',
      targetType: 'account',
      targetId: String(ctx.account.id),
      detail: { targetAccountId: ctx.account.id, by: 'self' },
      ip,
    })
  })
}
