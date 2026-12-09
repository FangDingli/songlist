import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { normalizeId, type AuditAction, type PaginatedResult } from '@songlist/shared'
import { and, asc, desc, eq, gte, isNull, lte, ne, sql } from 'drizzle-orm'
import { accounts, auditLogs, sessions, songs, streamers, type AccountRow } from '../../db/schema'
import type { AppDeps } from '../../deps'
import { AppError } from '../../lib/errors'
import { tryGlobalPublishLock, tryStreamerLock } from '../../lib/lock'
import { assertStrongPassword, generateInitialPassword, hashPassword } from '../../lib/password'
import { bumpAllStreamersDataRev, bumpDataRev } from '../../lib/rev'
import { nowIso } from '../../lib/time'
import { insertAudit } from '../audit/service'
import { purgePublishedStreamerAssets, unpublishStreamer } from '../publish/service'
import type {
  AdminAccountsQuery,
  AuditQuery,
  CreateAdminAccountBody,
  CreateStreamerBody,
  PatchAccountBody,
  StreamersOrderBody
} from './schemas'

export interface AdminAccountListItem {
  id: number
  uid: string
  role: 'user' | 'admin'
  status: 'active' | 'disabled'
  mustChangePassword: boolean
  lastLoginAt: string | null
  createdAt: string
  streamer: { id: string; title: string; liveroomId: string | null; publishedRev: number } | null
}

export interface AuditLogItemDto {
  id: number
  actor: { id: number; uid: string; role: string } | null
  action: AuditAction
  targetType: string | null
  targetId: string | null
  detail: Record<string, unknown> | null
  ip: string | null
  createdAt: string
}

export function listAdminAccounts(deps: AppDeps, query: AdminAccountsQuery): PaginatedResult<AdminAccountListItem> {
  const rows = deps.db
    .select({
      account: accounts,
      streamerId: streamers.id,
      streamerTitle: streamers.title,
      streamerLiveroomId: streamers.liveroomId,
      streamerPublishedRev: streamers.publishedRev
    })
    .from(accounts)
    .leftJoin(streamers, eq(streamers.accountId, accounts.id))
    .orderBy(asc(accounts.id))
    .all()

  const keyword = query.q?.toLowerCase()
  const filtered = keyword
    ? rows.filter(
        r =>
          r.account.uid.toLowerCase().includes(keyword) ||
          (r.streamerId?.toLowerCase().includes(keyword) ?? false) ||
          (r.streamerTitle?.toLowerCase().includes(keyword) ?? false) ||
          (r.streamerLiveroomId?.toLowerCase().includes(keyword) ?? false)
      )
    : rows

  const total = filtered.length
  const offset = (query.page - 1) * query.pageSize
  const items: AdminAccountListItem[] = filtered.slice(offset, offset + query.pageSize).map(r => ({
    id: r.account.id,
    uid: r.account.uid,
    role: r.account.role as 'user' | 'admin',
    status: r.account.status as 'active' | 'disabled',
    mustChangePassword: r.account.mustChangePassword === 1,
    lastLoginAt: r.account.lastLoginAt,
    createdAt: r.account.createdAt,
    streamer: r.streamerId
      ? {
          id: r.streamerId,
          title: r.streamerTitle ?? '',
          liveroomId: r.streamerLiveroomId ?? null,
          publishedRev: r.streamerPublishedRev ?? 0
        }
      : null
  }))

  return { items, total, page: query.page, pageSize: query.pageSize }
}

/** 管理员开通新主播：同一事务创建 user 账号 + 空歌单主播，初始密码仅返回一次 */
export async function adminCreateStreamer(
  deps: AppDeps,
  input: CreateStreamerBody,
  actor: AccountRow,
  ip: string
): Promise<{
  streamer: { id: string; title: string; liveroomId: string | null }
  account: { id: number; uid: string }
  initialPassword: string
}> {
  const dupUid = deps.db.select({ id: accounts.id }).from(accounts).where(eq(accounts.uid, input.uid)).get()
  if (dupUid) {
    throw new AppError('DUPLICATE_UID', 409, `UID ${input.uid} 已被占用`, { field: 'uid' })
  }
  const dupId = deps.db.select({ id: streamers.id }).from(streamers).where(eq(streamers.id, input.id)).get()
  if (dupId) {
    throw new AppError('DUPLICATE_STREAMER_ID', 409, `主播 id「${input.id}」已存在`, { field: 'id' })
  }

  const initialPassword = input.password ?? generateInitialPassword(12)
  if (input.password) {
    assertStrongPassword(input.password, { uid: input.uid })
  }
  const passwordHash = await hashPassword(initialPassword)
  const now = nowIso()

  const created = deps.db.transaction(tx => {
    const acc = tx
      .insert(accounts)
      .values({
        uid: input.uid,
        role: 'user',
        passwordHash,
        mustChangePassword: 1,
        status: 'active',
        createdAt: now,
        updatedAt: now
      })
      .returning()
      .get()

    const st = tx
      .insert(streamers)
      .values({
        id: input.id,
        accountId: acc.id,
        title: input.title,
        liveroomId: input.liveroomId ?? null,
        createdAt: now,
        updatedAt: now
      })
      .returning()
      .get()

    insertAudit(tx, {
      actorId: actor.id,
      actorRole: 'admin',
      action: 'account_changed',
      targetType: 'account',
      targetId: String(acc.id),
      detail: {
        change: 'create_streamer',
        targetAccountId: acc.id,
        streamerId: st.id,
        uid: acc.uid,
        ...(st.liveroomId ? { liveroomId: st.liveroomId } : {})
      },
      ip
    })

    return { acc, st }
  })

  return {
    streamer: { id: created.st.id, title: created.st.title, liveroomId: created.st.liveroomId },
    account: { id: created.acc.id, uid: created.acc.uid },
    initialPassword
  }
}

export async function adminCreateAdminAccount(
  deps: AppDeps,
  input: CreateAdminAccountBody,
  actor: AccountRow,
  ip: string
): Promise<{
  account: { id: number; uid: string; role: 'admin' }
  initialPassword: string
}> {
  const dupUid = deps.db.select({ id: accounts.id }).from(accounts).where(eq(accounts.uid, input.uid)).get()
  if (dupUid) {
    throw new AppError('DUPLICATE_UID', 409, `UID ${input.uid} 已被占用`, { field: 'uid' })
  }

  const initialPassword = input.password ?? generateInitialPassword(12)
  if (input.password) {
    assertStrongPassword(input.password, { uid: input.uid })
  }
  const passwordHash = await hashPassword(initialPassword)
  const now = nowIso()

  const created = deps.db.transaction(tx => {
    const acc = tx
      .insert(accounts)
      .values({
        uid: input.uid,
        role: 'admin',
        passwordHash,
        mustChangePassword: 1,
        status: 'active',
        createdAt: now,
        updatedAt: now
      })
      .returning()
      .get()

    insertAudit(tx, {
      actorId: actor.id,
      actorRole: 'admin',
      action: 'account_changed',
      targetType: 'account',
      targetId: String(acc.id),
      detail: { change: 'create_admin', targetAccountId: acc.id, uid: acc.uid },
      ip
    })

    return acc
  })

  return {
    account: { id: created.id, uid: created.uid, role: 'admin' },
    initialPassword
  }
}

export async function adminPatchAccount(
  deps: AppDeps,
  targetAccountId: number,
  input: PatchAccountBody,
  actor: AccountRow,
  ip: string
): Promise<
  | { status: 200; body: { initialPassword: string } }
  | { status: 200; body: { account: { id: number; uid: string; role: string; status: string } } }
  | { status: 200; body: { streamer: { id: string; liveroomId: string | null } } }
  | { status: 204; body: null }
> {
  const target = deps.db.select().from(accounts).where(eq(accounts.id, targetAccountId)).get()
  if (!target) {
    throw new AppError('NOT_FOUND', 404, '账号不存在')
  }

  const now = nowIso()

  if (input.action === 'reset_password') {
    const initialPassword = generateInitialPassword(12)
    const passwordHash = await hashPassword(initialPassword)

    deps.db.transaction(tx => {
      tx.update(accounts)
        .set({ passwordHash, mustChangePassword: 1, updatedAt: now })
        .where(eq(accounts.id, target.id))
        .run()

      // 重置密码后吊销该账号全部已有会话
      tx.update(sessions)
        .set({ revokedAt: now })
        .where(and(eq(sessions.accountId, target.id), isNull(sessions.revokedAt)))
        .run()

      insertAudit(tx, {
        actorId: actor.id,
        actorRole: 'admin',
        action: 'password_changed',
        targetType: 'account',
        targetId: String(target.id),
        detail: { targetAccountId: target.id, by: 'admin' },
        ip
      })
    })

    return { status: 200, body: { initialPassword } }
  }

  if (input.action === 'disable') {
    if (target.id === actor.id) {
      throw new AppError('CONFLICT', 409, '不能禁用当前登录的管理员账号')
    }
    if (target.role === 'admin' && target.status === 'active') {
      const otherAdmins = deps.db
        .select({ count: sql<number>`count(*)` })
        .from(accounts)
        .where(and(eq(accounts.role, 'admin'), eq(accounts.status, 'active'), ne(accounts.id, target.id)))
        .get()
      if (Number(otherAdmins?.count ?? 0) === 0) {
        throw new AppError('CONFLICT', 409, '至少需要保留一个启用的管理员账号')
      }
    }

    // 若要求同时下线，则先撤下线上静态产物，避免远端发布失败时账号已被半途禁用
    let didUnpublish = false
    let boundStreamerId: string | null = null
    if (input.unpublish) {
      const bound = deps.db
        .select({ id: streamers.id, publishedRev: streamers.publishedRev })
        .from(streamers)
        .where(eq(streamers.accountId, target.id))
        .get()
      if (bound && bound.publishedRev > 0) {
        boundStreamerId = bound.id
        const res = await unpublishStreamer(deps, bound.id, actor, ip)
        didUnpublish = res.unpublished
      }
    }

    deps.db.transaction(tx => {
      tx.update(accounts).set({ status: 'disabled', updatedAt: now }).where(eq(accounts.id, target.id)).run()

      tx.update(sessions)
        .set({ revokedAt: now })
        .where(and(eq(sessions.accountId, target.id), isNull(sessions.revokedAt)))
        .run()

      insertAudit(tx, {
        actorId: actor.id,
        actorRole: 'admin',
        action: 'account_changed',
        targetType: 'account',
        targetId: String(target.id),
        detail: {
          targetAccountId: target.id,
          change: 'disable',
          ...(boundStreamerId ? { streamerId: boundStreamerId } : {}),
          ...(didUnpublish ? { unpublished: true } : {})
        },
        ip
      })
    })

    return { status: 204, body: null }
  }

  if (input.action === 'enable') {
    deps.db.transaction(tx => {
      tx.update(accounts).set({ status: 'active', updatedAt: now }).where(eq(accounts.id, target.id)).run()

      insertAudit(tx, {
        actorId: actor.id,
        actorRole: 'admin',
        action: 'account_changed',
        targetType: 'account',
        targetId: String(target.id),
        detail: { targetAccountId: target.id, change: 'enable' },
        ip
      })
    })

    return { status: 204, body: null }
  }

  if (input.action === 'change_liveroom') {
    const bound = deps.db.select().from(streamers).where(eq(streamers.accountId, target.id)).get()
    if (!bound) {
      throw new AppError('NOT_FOUND', 404, '该账号未绑定主播，无法修改直播间 ID')
    }
    const nextLiveroom = input.liveroomId ?? null
    deps.db.transaction(tx => {
      tx.update(streamers).set({ liveroomId: nextLiveroom, updatedAt: now }).where(eq(streamers.id, bound.id)).run()
      bumpDataRev(tx, bound.id)
      insertAudit(tx, {
        actorId: actor.id,
        actorRole: 'admin',
        action: 'account_changed',
        targetType: 'account',
        targetId: String(target.id),
        detail: {
          targetAccountId: target.id,
          streamerId: bound.id,
          change: 'change_liveroom',
          prevLiveroomId: bound.liveroomId,
          nextLiveroomId: nextLiveroom
        },
        ip
      })
    })
    return {
      status: 200,
      body: {
        streamer: {
          id: bound.id,
          liveroomId: nextLiveroom
        }
      }
    }
  }

  // change_uid
  const dup = deps.db
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(eq(accounts.uid, input.uid), ne(accounts.id, target.id)))
    .get()
  if (dup) {
    throw new AppError('DUPLICATE_UID', 409, `UID ${input.uid} 已被其他账号占用`, { field: 'uid' })
  }

  const updated = deps.db.transaction(tx => {
    const row = tx
      .update(accounts)
      .set({ uid: input.uid, updatedAt: now })
      .where(eq(accounts.id, target.id))
      .returning()
      .get()!

    // UID 直接影响绑定主播发布出的 config.json，因此需标记未发布
    const bound = tx.select({ id: streamers.id }).from(streamers).where(eq(streamers.accountId, target.id)).get()
    if (bound) {
      bumpDataRev(tx, bound.id)
    }

    insertAudit(tx, {
      actorId: actor.id,
      actorRole: 'admin',
      action: 'account_changed',
      targetType: 'account',
      targetId: String(target.id),
      detail: { targetAccountId: target.id, change: 'change_uid', prevUid: target.uid, nextUid: input.uid },
      ip
    })

    return row
  })

  return {
    status: 200,
    body: {
      account: {
        id: updated.id,
        uid: updated.uid,
        role: updated.role,
        status: updated.status
      }
    }
  }
}

export interface DeleteStreamerResult {
  deleted: {
    streamerId: string
    accountId: number
    uid: string
    title: string
    songCount: number
    hadPublished: boolean
  }
}

/**
 * 管理员永久删除主播及关联普通账号：
 * - 若该主播曾发布过，先从发布目标（含 Cloudflare）原子撤下静态文件并更新 streamers.json；
 * - 单事务删除歌曲、主播（级联备份/别名/导入/背景图记录）及普通账号（级联会话），记录审计日志；
 * - 最后尽力清理本地上传目录中的原图与优化图文件，彻底释放主播 ID 与 B 站 UID。
 */
export async function adminDeleteStreamer(
  deps: AppDeps,
  rawStreamerId: string,
  actor: AccountRow,
  ip: string
): Promise<DeleteStreamerResult> {
  const streamerId = normalizeId(rawStreamerId)
  return tryGlobalPublishLock(() =>
    tryStreamerLock(streamerId, 'PUBLISH_LOCKED', '该主播正在发布或执行写操作', async () => {
      const row = deps.db
        .select({
          streamer: streamers,
          account: accounts
        })
        .from(streamers)
        .innerJoin(accounts, eq(streamers.accountId, accounts.id))
        .where(eq(streamers.id, streamerId))
        .get()

      if (!row) {
        throw new AppError('NOT_FOUND', 404, '主播不存在')
      }
      if (row.account.role !== 'user') {
        throw new AppError('CONFLICT', 409, '不能删除绑定在管理员账号上的数据')
      }

      const activeSongRow = deps.db
        .select({ count: sql<number>`count(*)` })
        .from(songs)
        .where(and(eq(songs.streamerId, streamerId), isNull(songs.deletedAt)))
        .get()
      const songCount = Number(activeSongRow?.count ?? 0)
      const hadPublished = row.streamer.publishedRev > 0

      if (hadPublished) {
        await purgePublishedStreamerAssets(deps, streamerId)
      } else {
        // 未发布过的主播仅清理本地可能残留的静态目录，避免触发不必要的远程部署
        await rm(join(deps.env.PUBLISH_DIR, 'streamers', streamerId), { recursive: true, force: true }).catch(() => {})
        await rm(join(deps.env.PUBLISH_DIR, 'bg', streamerId), { recursive: true, force: true }).catch(() => {})
      }

      deps.db.transaction(tx => {
        tx.delete(songs).where(eq(songs.streamerId, streamerId)).run()
        tx.delete(streamers).where(eq(streamers.id, streamerId)).run()
        tx.delete(accounts)
          .where(and(eq(accounts.id, row.account.id), eq(accounts.role, 'user')))
          .run()

        insertAudit(tx, {
          actorId: actor.id,
          actorRole: 'admin',
          action: 'account_changed',
          targetType: 'streamer',
          targetId: streamerId,
          detail: {
            change: 'delete_streamer',
            targetAccountId: row.account.id,
            streamerId,
            uid: row.account.uid,
            title: row.streamer.title,
            songCount,
            hadPublished
          },
          ip
        })
      })

      await rm(join(deps.env.UPLOAD_DIR, 'streamers', streamerId), { recursive: true, force: true }).catch(() => {})

      return {
        deleted: {
          streamerId,
          accountId: row.account.id,
          uid: row.account.uid,
          title: row.streamer.title,
          songCount,
          hadPublished
        }
      }
    })
  )
}

export function adminUpdateStreamersOrder(deps: AppDeps, input: StreamersOrderBody): void {
  const normalizedIds = input.ids.map(normalizeId)
  const existing = deps.db.select({ id: streamers.id }).from(streamers).all()
  const existingSet = new Set(existing.map(s => s.id))
  const uniqueSet = new Set(normalizedIds)

  if (
    normalizedIds.length !== existing.length ||
    uniqueSet.size !== normalizedIds.length ||
    normalizedIds.some(id => !existingSet.has(id))
  ) {
    throw new AppError('VALIDATION_ERROR', 422, '排序列表必须不多不少包含全部主播 id')
  }

  deps.db.transaction(tx => {
    normalizedIds.forEach((id, idx) => {
      tx.update(streamers)
        .set({ displayOrder: (idx + 1) * 10 })
        .where(eq(streamers.id, id))
        .run()
    })
    bumpAllStreamersDataRev(tx)
  })
}

export function listAuditLogs(deps: AppDeps, query: AuditQuery): PaginatedResult<AuditLogItemDto> {
  const conditions = []
  if (query.action) conditions.push(eq(auditLogs.action, query.action))
  if (query.from) conditions.push(gte(auditLogs.createdAt, query.from))
  if (query.to) conditions.push(lte(auditLogs.createdAt, query.to))

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined

  const totalRow = deps.db
    .select({ count: sql<number>`count(*)` })
    .from(auditLogs)
    .where(whereClause)
    .get()
  const total = Number(totalRow?.count ?? 0)

  const offset = (query.page - 1) * query.pageSize
  const rows = deps.db
    .select({
      log: auditLogs,
      actorUid: accounts.uid
    })
    .from(auditLogs)
    .leftJoin(accounts, eq(auditLogs.actorId, accounts.id))
    .where(whereClause)
    .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
    .limit(query.pageSize)
    .offset(offset)
    .all()

  const items: AuditLogItemDto[] = rows.map(r => {
    let parsedDetail: Record<string, unknown> | null = null
    if (r.log.detail) {
      try {
        parsedDetail = JSON.parse(r.log.detail) as Record<string, unknown>
      } catch {
        parsedDetail = { raw: r.log.detail }
      }
    }
    return {
      id: r.log.id,
      actor: r.log.actorId ? { id: r.log.actorId, uid: r.actorUid ?? '', role: r.log.actorRole } : null,
      action: r.log.action as AuditAction,
      targetType: r.log.targetType,
      targetId: r.log.targetId,
      detail: parsedDetail,
      ip: r.log.ip,
      createdAt: r.log.createdAt
    }
  })

  return { items, total, page: query.page, pageSize: query.pageSize }
}
