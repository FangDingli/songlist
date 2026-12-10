import { and, desc, eq, sql } from 'drizzle-orm'
import { accounts, announcementReads, announcements, type AccountRow } from '../../db/schema'
import type { AppDeps } from '../../deps'
import { AppError } from '../../lib/errors'
import { nowIso } from '../../lib/time'
import type {
  AdminAnnouncementsQuery,
  AnnouncementLevel,
  AnnouncementStatus,
  CreateAnnouncementBody,
  PatchAnnouncementBody
} from './schemas'

export interface PublishedAnnouncementDto {
  id: number
  title: string
  content: string
  level: AnnouncementLevel
  pinned: boolean
  publishedAt: string
  updatedAt: string
  isRead: boolean
}

export interface AdminAnnouncementDto {
  id: number
  title: string
  content: string
  level: AnnouncementLevel
  pinned: boolean
  status: AnnouncementStatus
  authorUid: string | null
  readCount: number
  publishedAt: string | null
  createdAt: string
  updatedAt: string
}

/** 查询当前登录账号可见的已发布公告列表与未读数量 */
export function listPublishedAnnouncements(
  deps: AppDeps,
  accountId: number
): { items: PublishedAnnouncementDto[]; unreadCount: number } {
  const rows = deps.db
    .select()
    .from(announcements)
    .where(eq(announcements.status, 'published'))
    .orderBy(desc(announcements.pinned), desc(announcements.publishedAt), desc(announcements.id))
    .all()

  const readRows = deps.db
    .select({ announcementId: announcementReads.announcementId })
    .from(announcementReads)
    .where(eq(announcementReads.accountId, accountId))
    .all()
  const readSet = new Set(readRows.map(r => r.announcementId))

  const items: PublishedAnnouncementDto[] = rows.map(row => ({
    id: row.id,
    title: row.title,
    content: row.content,
    level: row.level as AnnouncementLevel,
    pinned: row.pinned === 1,
    publishedAt: row.publishedAt ?? row.createdAt,
    updatedAt: row.updatedAt,
    isRead: readSet.has(row.id)
  }))

  const unreadCount = items.filter(item => !item.isRead).length
  return { items, unreadCount }
}

/** 标记单条已发布公告为已读（幂等） */
export function markAnnouncementRead(deps: AppDeps, accountId: number, announcementId: number): void {
  const existing = deps.db
    .select({ id: announcements.id, status: announcements.status })
    .from(announcements)
    .where(eq(announcements.id, announcementId))
    .get()

  if (!existing || existing.status !== 'published') {
    throw new AppError('NOT_FOUND', 404, '公告不存在或尚未发布')
  }

  deps.db.insert(announcementReads).values({ accountId, announcementId, readAt: nowIso() }).onConflictDoNothing().run()
}

/** 标记当前所有已发布公告为已读（幂等） */
export function markAllAnnouncementsRead(deps: AppDeps, accountId: number): void {
  const published = deps.db
    .select({ id: announcements.id })
    .from(announcements)
    .where(eq(announcements.status, 'published'))
    .all()

  if (published.length === 0) return

  const now = nowIso()
  deps.db.transaction(tx => {
    for (const row of published) {
      tx.insert(announcementReads)
        .values({ accountId, announcementId: row.id, readAt: now })
        .onConflictDoNothing()
        .run()
    }
  })
}

/** 管理员查看全部公告（草稿 + 已发布），附带已读人数 */
export function listAdminAnnouncements(
  deps: AppDeps,
  query: AdminAnnouncementsQuery
): { items: AdminAnnouncementDto[] } {
  const whereClause = query.status === 'all' ? undefined : eq(announcements.status, query.status)

  const rows = deps.db
    .select({
      announcement: announcements,
      authorUid: accounts.uid
    })
    .from(announcements)
    .leftJoin(accounts, eq(announcements.authorId, accounts.id))
    .where(whereClause)
    .orderBy(desc(announcements.pinned), desc(announcements.updatedAt), desc(announcements.id))
    .all()

  const readCounts = deps.db
    .select({
      announcementId: announcementReads.announcementId,
      count: sql<number>`count(*)`
    })
    .from(announcementReads)
    .groupBy(announcementReads.announcementId)
    .all()
  const countMap = new Map(readCounts.map(r => [r.announcementId, Number(r.count ?? 0)]))

  const items: AdminAnnouncementDto[] = rows.map(r => ({
    id: r.announcement.id,
    title: r.announcement.title,
    content: r.announcement.content,
    level: r.announcement.level as AnnouncementLevel,
    pinned: r.announcement.pinned === 1,
    status: r.announcement.status as AnnouncementStatus,
    authorUid: r.authorUid ?? null,
    readCount: countMap.get(r.announcement.id) ?? 0,
    publishedAt: r.announcement.publishedAt,
    createdAt: r.announcement.createdAt,
    updatedAt: r.announcement.updatedAt
  }))

  return { items }
}

/** 管理员新建公告（可保存为草稿或立即发布） */
export function adminCreateAnnouncement(
  deps: AppDeps,
  input: CreateAnnouncementBody,
  actor: Pick<AccountRow, 'id' | 'uid'>
): AdminAnnouncementDto {
  const now = nowIso()
  const status: AnnouncementStatus = input.publishNow ? 'published' : 'draft'
  const publishedAt = input.publishNow ? now : null

  const row = deps.db
    .insert(announcements)
    .values({
      title: input.title,
      content: input.content,
      level: input.level,
      pinned: input.pinned ? 1 : 0,
      status,
      authorId: actor.id,
      publishedAt,
      createdAt: now,
      updatedAt: now
    })
    .returning()
    .get()!

  return {
    id: row.id,
    title: row.title,
    content: row.content,
    level: row.level as AnnouncementLevel,
    pinned: row.pinned === 1,
    status: row.status as AnnouncementStatus,
    authorUid: actor.uid,
    readCount: 0,
    publishedAt: row.publishedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  }
}

/** 管理员更新公告内容、置顶或发布/撤回状态 */
export function adminUpdateAnnouncement(deps: AppDeps, id: number, input: PatchAnnouncementBody): AdminAnnouncementDto {
  const existing = deps.db
    .select({
      announcement: announcements,
      authorUid: accounts.uid
    })
    .from(announcements)
    .leftJoin(accounts, eq(announcements.authorId, accounts.id))
    .where(eq(announcements.id, id))
    .get()

  if (!existing) {
    throw new AppError('NOT_FOUND', 404, '公告不存在')
  }

  const now = nowIso()
  const nextStatus = (input.status ?? existing.announcement.status) as AnnouncementStatus
  let nextPublishedAt = existing.announcement.publishedAt
  if (input.status === 'published' && existing.announcement.status !== 'published') {
    nextPublishedAt = now
  } else if (input.status === 'draft') {
    nextPublishedAt = null
  }

  const updated = deps.db
    .update(announcements)
    .set({
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.content !== undefined ? { content: input.content } : {}),
      ...(input.level !== undefined ? { level: input.level } : {}),
      ...(input.pinned !== undefined ? { pinned: input.pinned ? 1 : 0 } : {}),
      status: nextStatus,
      publishedAt: nextPublishedAt,
      updatedAt: now
    })
    .where(eq(announcements.id, id))
    .returning()
    .get()!

  const readRow = deps.db
    .select({ count: sql<number>`count(*)` })
    .from(announcementReads)
    .where(eq(announcementReads.announcementId, id))
    .get()

  return {
    id: updated.id,
    title: updated.title,
    content: updated.content,
    level: updated.level as AnnouncementLevel,
    pinned: updated.pinned === 1,
    status: updated.status as AnnouncementStatus,
    authorUid: existing.authorUid ?? null,
    readCount: Number(readRow?.count ?? 0),
    publishedAt: updated.publishedAt,
    createdAt: updated.createdAt,
    updatedAt: updated.updatedAt
  }
}

/** 管理员删除公告（级联清除已读记录） */
export function adminDeleteAnnouncement(deps: AppDeps, id: number): void {
  const existing = deps.db.select({ id: announcements.id }).from(announcements).where(eq(announcements.id, id)).get()
  if (!existing) {
    throw new AppError('NOT_FOUND', 404, '公告不存在')
  }
  deps.db
    .delete(announcements)
    .where(and(eq(announcements.id, id)))
    .run()
}
