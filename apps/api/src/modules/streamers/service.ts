import {
  deriveSeed,
  isPaidSong,
  normalizeAlias,
  normalizeHexColor,
  songLangs,
  songTags,
  type AvatarLinkTarget,
  type PublishedConfig,
  type PublishedSong,
  type Role
} from '@songlist/shared'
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
import { buildPublishedConfig, formatBgUrl, projectSong } from '../publish/projection'
import type { StreamerPatchInput } from './schemas'

export { formatBgUrl }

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

export interface BackgroundSlotDto {
  id: number
  slot: 'desktop' | 'mobile'
  hash: string
  width: number
  height: number
  bytes: number
  /** 发布后的公开路径 */
  url: string
  /** 后台鉴权缩略图 / 预览地址（未发布亦可访问） */
  previewUrl: string
  /** 后台鉴权原图地址（供在线裁剪使用） */
  originalPreviewUrl: string
  createdAt: string
}

export interface BackgroundSlotsDto {
  desktop: BackgroundSlotDto | null
  mobile: BackgroundSlotDto | null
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
  avatarLinkTarget: AvatarLinkTarget
  mobileCols: 1 | 2
  orderTemplate: string | null
  emptyFieldText: string | null
  liveroomId: string | null
  favicon: string | null
  theme: string | null
  themeForced: boolean
  aliases: string[]
  songsUpdatedAt: string | null
  account: { id: number; uid: string }
  /** 兼容旧版单图结构（优先展示桌面槽位，否则移动槽位） */
  background: BackgroundDto | null
  /** 双端独立背景图槽位 */
  backgrounds: BackgroundSlotsDto
  songCount: number
  dataRev: number
  publishedRev: number
  dirty: boolean
  lastPublishedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface StreamerPreviewDto {
  id: string
  config: PublishedConfig
  songs: PublishedSong[]
  dirty: boolean
  dataRev: number
  publishedRev: number
}

export function resolveActiveBackgrounds(
  db: AppDb,
  streamerId: string
): { desktop: BackgroundImageRow | null; mobile: BackgroundImageRow | null; all: BackgroundImageRow[] } {
  const activeRows = db
    .select()
    .from(backgroundImages)
    .where(and(eq(backgroundImages.streamerId, streamerId), eq(backgroundImages.status, 'active')))
    .all()

  const bothRow = activeRows.find(r => r.slot === 'both') ?? null
  const desktopRow = activeRows.find(r => r.slot === 'desktop') ?? bothRow
  const mobileRow = activeRows.find(r => r.slot === 'mobile') ?? bothRow
  return { desktop: desktopRow, mobile: mobileRow, all: activeRows }
}

export function toBackgroundSlotDto(
  bg: BackgroundImageRow,
  variant: 'desktop' | 'mobile',
  baseUrl: string
): BackgroundSlotDto {
  const sid = encodeURIComponent(bg.streamerId)
  const v = encodeURIComponent(bg.hash.slice(0, 16))
  return {
    id: bg.id,
    slot: variant,
    hash: bg.hash,
    width: bg.width,
    height: bg.height,
    bytes: bg.bytes,
    url: formatBgUrl(baseUrl, bg.streamerId, bg.hash, variant),
    previewUrl: `/api/streamers/${sid}/backgrounds/file/${variant}?v=${v}`,
    originalPreviewUrl: `/api/streamers/${sid}/backgrounds/file/${variant}-original?v=${v}`,
    createdAt: bg.createdAt
  }
}

export function toBackgroundSlotsDto(
  desktop: BackgroundImageRow | null,
  mobile: BackgroundImageRow | null,
  baseUrl: string
): BackgroundSlotsDto {
  return {
    desktop: desktop ? toBackgroundSlotDto(desktop, 'desktop', baseUrl) : null,
    mobile: mobile ? toBackgroundSlotDto(mobile, 'mobile', baseUrl) : null
  }
}

export function toBackgroundDto(
  bg: BackgroundImageRow,
  baseUrl: string,
  pair?: { desktop: BackgroundImageRow | null; mobile: BackgroundImageRow | null }
): BackgroundDto {
  const desktopRow = pair ? pair.desktop : bg
  const mobileRow = pair ? pair.mobile : bg
  return {
    id: bg.id,
    hash: bg.hash,
    width: bg.width,
    height: bg.height,
    bytes: bg.bytes,
    mobileUrl: mobileRow ? formatBgUrl(baseUrl, mobileRow.streamerId, mobileRow.hash, 'mobile') : '',
    desktopUrl: desktopRow ? formatBgUrl(baseUrl, desktopRow.streamerId, desktopRow.hash, 'desktop') : '',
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

  const { desktop: activeDesktop, mobile: activeMobile } = resolveActiveBackgrounds(db, streamerId)
  const primaryBg = activeDesktop ?? activeMobile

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
    avatarLinkTarget: s.avatarLinkTarget === 'profile' ? 'profile' : 'live',
    mobileCols: (s.mobileCols === 2 ? 2 : 1) as 1 | 2,
    orderTemplate: s.orderTemplate,
    emptyFieldText: s.emptyFieldText,
    liveroomId: s.liveroomId,
    favicon: s.favicon,
    theme: s.theme,
    themeForced: s.themeForced === 1,
    aliases: aliasRows.map(a => a.aliasDisplay),
    songsUpdatedAt: s.songsUpdatedAt,
    account: row.account,
    background: primaryBg
      ? toBackgroundDto(primaryBg, publicBaseUrl, { desktop: activeDesktop, mobile: activeMobile })
      : null,
    backgrounds: toBackgroundSlotsDto(activeDesktop, activeMobile, publicBaseUrl),
    songCount: Number(songCountRow?.count ?? 0),
    dataRev: s.dataRev,
    publishedRev: s.publishedRev,
    dirty: s.dataRev !== s.publishedRev,
    lastPublishedAt: s.lastPublishedAt,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt
  }
}

/** 构造当前主播数据库草稿的观众端预览载荷（含未发布曲库、配置与背景图） */
export function getStreamerPreview(db: AppDb, streamerId: string, publicBaseUrl: string): StreamerPreviewDto {
  const row = db
    .select({
      streamer: streamers,
      accountUid: accounts.uid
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

  const { desktop: activeDesktop, mobile: activeMobile } = resolveActiveBackgrounds(db, streamerId)
  const sid = encodeURIComponent(streamerId)
  const bgUrlOverride =
    activeDesktop || activeMobile
      ? {
          ...(activeDesktop
            ? { desktop: `/api/streamers/${sid}/backgrounds/file/desktop?v=${activeDesktop.hash.slice(0, 16)}` }
            : {}),
          ...(activeMobile
            ? { mobile: `/api/streamers/${sid}/backgrounds/file/mobile?v=${activeMobile.hash.slice(0, 16)}` }
            : {})
        }
      : undefined

  const config = buildPublishedConfig({
    streamer: row.streamer,
    accountUid: row.accountUid,
    aliases: aliasRows.map(a => a.aliasDisplay),
    activeDesktopBg: activeDesktop,
    activeMobileBg: activeMobile,
    publicBaseUrl,
    bgUrlOverride
  })

  const activeSongs = db
    .select()
    .from(songs)
    .where(and(eq(songs.streamerId, streamerId), isNull(songs.deletedAt)))
    .orderBy(asc(songs.position), asc(songs.id))
    .all()

  return {
    id: row.streamer.id,
    config,
    songs: activeSongs.map(projectSong),
    dirty: row.streamer.dataRev !== row.streamer.publishedRev,
    dataRev: row.streamer.dataRev,
    publishedRev: row.streamer.publishedRev
  }
}

export async function updateStreamerConfig(
  deps: AppDeps,
  streamerId: string,
  input: StreamerPatchInput,
  actorRole: Role = 'admin'
): Promise<StreamerDetailDto> {
  if (input.liveroomId !== undefined && actorRole !== 'admin') {
    throw new AppError('FORBIDDEN', 403, '直播间 ID 仅允许管理员维护', { field: 'liveroomId' })
  }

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
          ...(input.avatarLinkTarget !== undefined ? { avatarLinkTarget: input.avatarLinkTarget } : {}),
          ...(input.mobileCols !== undefined ? { mobileCols: input.mobileCols } : {}),
          ...(input.orderTemplate !== undefined ? { orderTemplate: input.orderTemplate } : {}),
          ...(input.emptyFieldText !== undefined ? { emptyFieldText: input.emptyFieldText } : {}),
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

const AVATAR_PROXY_MAX_BYTES = 3 * 1024 * 1024
const BILIBILI_AVATAR_API = 'https://workers.vrp.moe/api/bilibili/avatar'

function isSafeExternalAvatarUrl(raw: string): boolean {
  try {
    const u = new URL(raw)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false
    const host = u.hostname.toLowerCase()
    if (
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host === '[::1]' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false
    }
    return true
  } catch {
    return false
  }
}

/**
 * 代理获取主播头像图片供管理后台二维码 Canvas 同源绘制（避免外链图床缺 CORS 头导致下载 PNG 无法嵌入头像）。
 * 仅请求当前主播在数据库中登记的 UID 动态地址或静态头像地址，不接受任意外部 URL。
 */
export async function fetchStreamerAvatarProxy(
  db: AppDb,
  streamerId: string
): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  const row = db
    .select({
      avatar: streamers.avatar,
      avatarManual: streamers.avatarManual,
      uid: accounts.uid
    })
    .from(streamers)
    .innerJoin(accounts, eq(streamers.accountId, accounts.id))
    .where(eq(streamers.id, streamerId))
    .get()

  if (!row) {
    throw new AppError('NOT_FOUND', 404, '主播不存在')
  }

  const candidates: string[] = []
  const uid = row.uid?.trim()
  if (uid && /^\d+$/.test(uid) && row.avatarManual !== 1) {
    candidates.push(`${BILIBILI_AVATAR_API}/${uid}`)
  }
  const staticAvatar = row.avatar?.trim()
  if (staticAvatar && isSafeExternalAvatarUrl(staticAvatar)) {
    candidates.push(staticAvatar)
  }

  for (const url of new Set(candidates)) {
    try {
      const res = await fetch(url, {
        redirect: 'follow',
        signal: AbortSignal.timeout(5000),
        headers: { Accept: 'image/*' }
      })
      if (!res.ok) continue
      const contentType = (res.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
      if (!contentType.startsWith('image/')) continue
      const ab = await res.arrayBuffer()
      if (ab.byteLength === 0 || ab.byteLength > AVATAR_PROXY_MAX_BYTES) continue
      return { bytes: new Uint8Array(ab), contentType }
    } catch {
      /* 尝试下一个候选头像地址 */
    }
  }

  return null
}
