import { deriveSeed, isPaidSong, normalizeAlias, normalizeHexColor, songLangs, songTags } from '@songlist/shared'
import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm'
import type { AppDb } from '../../db/client'
import {
  accounts,
  backgroundImages,
  songs,
  streamerAliases,
  streamers,
  type AccountRow,
  type BackgroundImageRow
} from '../../db/schema'
import type { AppDeps } from '../../deps'
import { AppError } from '../../lib/errors'
import { withStreamerLock } from '../../lib/lock'
import { bumpDataRev } from '../../lib/rev'
import { nowIso } from '../../lib/time'
import type { StreamerPatchInput } from './schemas'

export interface BackgroundDto {
  id: number
  hash: string
  width: number
  height: number
  bytes: number
  mobileUrl: string
  desktopUrl: string
  createdAt: string
}

export interface StreamerSummaryDto {
  id: string
  title: string
  subtitle: string | null
  theme: string | null
  avatar: string | null
  avatarManual: boolean
  accountUid: string
  accountStatus: 'active' | 'disabled'
  displayOrder: number | null
  songCount: number
  dataRev: number
  publishedRev: number
  dirty: boolean
  lastPublishedAt: string | null
  updatedAt: string
}

export interface StreamerDetailDto {
  id: string
  title: string
  subtitle: string | null
  avatar: string | null
  avatarManual: boolean
  mobileCols: 1 | 2
  orderTemplate: string | null
  liveroomId: string | null
  favicon: string | null
  theme: string | null
  themeForced: boolean
  aliases: string[]
  songsUpdatedAt: string | null
  account: { id: number; uid: string }
  background: BackgroundDto | null
  songCount: number
  dataRev: number
  publishedRev: number
  dirty: boolean
  lastPublishedAt: string | null
  createdAt: string
  updatedAt: string
}

export function formatBgUrl(baseUrl: string, streamerId: string, hash: string, variant: 'mobile' | 'desktop'): string {
  const base = baseUrl.replace(/\/+$/, '')
  return `${base}/bg/${streamerId}/${hash}-${variant}.webp`
}

export function toBackgroundDto(bg: BackgroundImageRow, baseUrl: string): BackgroundDto {
  return {
    id: bg.id,
    hash: bg.hash,
    width: bg.width,
    height: bg.height,
    bytes: bg.bytes,
    mobileUrl: formatBgUrl(baseUrl, bg.streamerId, bg.hash, 'mobile'),
    desktopUrl: formatBgUrl(baseUrl, bg.streamerId, bg.hash, 'desktop'),
    createdAt: bg.createdAt
  }
}

export function listStreamers(db: AppDb, account: AccountRow): StreamerSummaryDto[] {
  const baseQuery = db
    .select({
      id: streamers.id,
      title: streamers.title,
      subtitle: streamers.subtitle,
      theme: streamers.theme,
      avatar: streamers.avatar,
      avatarManual: streamers.avatarManual,
      displayOrder: streamers.displayOrder,
      dataRev: streamers.dataRev,
      publishedRev: streamers.publishedRev,
      lastPublishedAt: streamers.lastPublishedAt,
      updatedAt: streamers.updatedAt,
      accountUid: accounts.uid,
      accountStatus: accounts.status
    })
    .from(streamers)
    .innerJoin(accounts, eq(streamers.accountId, accounts.id))

  const rows =
    account.role === 'admin'
      ? baseQuery.orderBy(sql`${streamers.displayOrder} IS NULL`, asc(streamers.displayOrder), asc(streamers.id)).all()
      : baseQuery.where(eq(streamers.accountId, account.id)).all()

  if (rows.length === 0) return []

  const counts = db
    .select({
      streamerId: songs.streamerId,
      count: sql<number>`count(*)`
    })
    .from(songs)
    .where(
      and(
        inArray(
          songs.streamerId,
          rows.map(r => r.id)
        ),
        isNull(songs.deletedAt)
      )
    )
    .groupBy(songs.streamerId)
    .all()

  const countMap = new Map(counts.map(c => [c.streamerId, Number(c.count)]))

  return rows.map(r => ({
    id: r.id,
    title: r.title,
    subtitle: r.subtitle,
    theme: r.theme,
    avatar: r.avatar,
    avatarManual: Boolean(r.avatarManual),
    accountUid: r.accountUid,
    accountStatus: r.accountStatus as 'active' | 'disabled',
    displayOrder: r.displayOrder,
    songCount: countMap.get(r.id) ?? 0,
    dataRev: r.dataRev,
    publishedRev: r.publishedRev,
    dirty: r.dataRev !== r.publishedRev,
    lastPublishedAt: r.lastPublishedAt,
    updatedAt: r.updatedAt
  }))
}

export function getStreamerDetail(db: AppDb, streamerId: string, publicBaseUrl: string): StreamerDetailDto {
  const row = db
    .select({
      streamer: streamers,
      account: { id: accounts.id, uid: accounts.uid }
    })
    .from(streamers)
    .innerJoin(accounts, eq(streamers.accountId, accounts.id))
    .where(eq(streamers.id, streamerId))
    .get()

  if (!row) {
    throw new AppError('NOT_FOUND', 404, '主播不存在')
  }

  const aliasRows = db
    .select({ aliasDisplay: streamerAliases.aliasDisplay })
    .from(streamerAliases)
    .where(eq(streamerAliases.streamerId, streamerId))
    .orderBy(sql`rowid ASC`)
    .all()

  const activeBg = db
    .select()
    .from(backgroundImages)
    .where(and(eq(backgroundImages.streamerId, streamerId), eq(backgroundImages.status, 'active')))
    .get()

  const songCountRow = db
    .select({ count: sql<number>`count(*)` })
    .from(songs)
    .where(and(eq(songs.streamerId, streamerId), isNull(songs.deletedAt)))
    .get()

  const s = row.streamer
  return {
    id: s.id,
    title: s.title,
    subtitle: s.subtitle,
    avatar: s.avatar,
    avatarManual: s.avatarManual === 1,
    mobileCols: (s.mobileCols === 2 ? 2 : 1) as 1 | 2,
    orderTemplate: s.orderTemplate,
    liveroomId: s.liveroomId,
    favicon: s.favicon,
    theme: s.theme,
    themeForced: s.themeForced === 1,
    aliases: aliasRows.map(a => a.aliasDisplay),
    songsUpdatedAt: s.songsUpdatedAt,
    account: row.account,
    background: activeBg ? toBackgroundDto(activeBg, publicBaseUrl) : null,
    songCount: Number(songCountRow?.count ?? 0),
    dataRev: s.dataRev,
    publishedRev: s.publishedRev,
    dirty: s.dataRev !== s.publishedRev,
    lastPublishedAt: s.lastPublishedAt,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt
  }
}

export async function updateStreamerConfig(
  deps: AppDeps,
  streamerId: string,
  input: StreamerPatchInput
): Promise<StreamerDetailDto> {
  return withStreamerLock(streamerId, () => {
    const existing = deps.db.select().from(streamers).where(eq(streamers.id, streamerId)).get()
    if (!existing) {
      throw new AppError('NOT_FOUND', 404, '主播不存在')
    }

    // 整理别名并检查跨主播唯一性
    let normalizedAliases: Array<{ norm: string; display: string }> | undefined
    if (input.aliases !== undefined) {
      const seen = new Set<string>()
      normalizedAliases = []
      for (const raw of input.aliases) {
        const display = raw.trim()
        const norm = normalizeAlias(display)
        if (!norm || seen.has(norm)) continue
        seen.add(norm)
        normalizedAliases.push({ norm, display })
      }
      if (normalizedAliases.length > 0) {
        const conflicts = deps.db
          .select({ aliasNorm: streamerAliases.aliasNorm, aliasDisplay: streamerAliases.aliasDisplay })
          .from(streamerAliases)
          .where(
            and(
              inArray(
                streamerAliases.aliasNorm,
                normalizedAliases.map(a => a.norm)
              ),
              ne(streamerAliases.streamerId, streamerId)
            )
          )
          .all()
        if (conflicts.length > 0) {
          throw new AppError('DUPLICATE_ALIAS', 409, `别名「${conflicts[0]!.aliasDisplay}」已被其他主播使用`, {
            field: 'aliases',
            conflicts: conflicts.map(c => c.aliasDisplay)
          })
        }
      }
    }

    // theme 与 themeForced 联动：当最终 themeForced=false 时，需对主题色执行 deriveSeed
    const nextThemeForced = input.themeForced ?? existing.themeForced === 1
    let nextTheme: string | null | undefined = input.theme
    if (input.theme !== undefined || input.themeForced !== undefined) {
      const candidate = input.theme !== undefined ? input.theme : existing.theme
      if (candidate === null || candidate === undefined) {
        nextTheme = null
      } else {
        nextTheme = nextThemeForced ? normalizeHexColor(candidate) : deriveSeed(candidate)
      }
    }

    const now = nowIso()
    deps.db.transaction(tx => {
      tx.update(streamers)
        .set({
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.subtitle !== undefined ? { subtitle: input.subtitle } : {}),
          ...(input.avatar !== undefined ? { avatar: input.avatar } : {}),
          ...(input.avatarManual !== undefined ? { avatarManual: input.avatarManual ? 1 : 0 } : {}),
          ...(input.mobileCols !== undefined ? { mobileCols: input.mobileCols } : {}),
          ...(input.orderTemplate !== undefined ? { orderTemplate: input.orderTemplate } : {}),
          ...(input.liveroomId !== undefined ? { liveroomId: input.liveroomId } : {}),
          ...(input.favicon !== undefined ? { favicon: input.favicon } : {}),
          ...(nextTheme !== undefined ? { theme: nextTheme } : {}),
          ...(input.themeForced !== undefined ? { themeForced: input.themeForced ? 1 : 0 } : {})
        })
        .where(eq(streamers.id, streamerId))
        .run()

      if (normalizedAliases !== undefined) {
        tx.delete(streamerAliases).where(eq(streamerAliases.streamerId, streamerId)).run()
        for (const alias of normalizedAliases) {
          tx.insert(streamerAliases)
            .values({
              aliasNorm: alias.norm,
              aliasDisplay: alias.display,
              streamerId,
              createdAt: now
            })
            .run()
        }
      }

      // 仅修改配置不更新 songs_updated_at
      bumpDataRev(tx, streamerId)
    })

    return getStreamerDetail(deps.db, streamerId, deps.publishTarget.publicBaseUrl())
  })
}

export interface StreamerTagsDto {
  languages: Array<{ name: string; count: number }>
  genres: Array<{ name: string; count: number }>
  paid: { paid: number; free: number }
}

/** 按与观众侧一致的分隔符语义统计语种、类型与付费计数 */
export function getStreamerTags(db: AppDb, streamerId: string): StreamerTagsDto {
  const rows = db
    .select({
      lang: songs.lang,
      genre: songs.genre,
      paid: songs.paid,
      sc: songs.sc
    })
    .from(songs)
    .where(and(eq(songs.streamerId, streamerId), isNull(songs.deletedAt)))
    .all()

  const langCounts = new Map<string, number>()
  const genreCounts = new Map<string, number>()
  let paidCount = 0
  let freeCount = 0

  for (const row of rows) {
    for (const lang of songLangs(row)) {
      if (lang === '未知') continue
      langCounts.set(lang, (langCounts.get(lang) ?? 0) + 1)
    }
    for (const tag of songTags(row)) {
      if (tag === '未知') continue
      genreCounts.set(tag, (genreCounts.get(tag) ?? 0) + 1)
    }
    if (isPaidSong(row)) paidCount++
    else freeCount++
  }

  const sortEntries = (map: Map<string, number>) =>
    [...map.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-Hans-CN'))

  return {
    languages: sortEntries(langCounts),
    genres: sortEntries(genreCounts),
    paid: { paid: paidCount, free: freeCount }
  }
}
