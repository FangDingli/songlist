import type { AvatarLinkTarget, PublishedConfig, PublishedSong } from '@songlist/shared'
import type { BackgroundImageRow, SongRow, StreamerRow } from '../../db/schema'

export function formatBgUrl(baseUrl: string, streamerId: string, hash: string, variant: 'mobile' | 'desktop'): string {
  const base = baseUrl.replace(/\/+$/, '')
  return `${base}/bg/${streamerId}/${hash}-${variant}.webp`
}

function nonEmpty(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

/**
 * 将数据库歌曲行投影为观众侧 songs.json 单条结构（v1 契约）。
 * 严禁输出 id / position / normalized_title / source / field_provenance / 时间戳。
 */
export function projectSong(row: SongRow): PublishedSong {
  const scTrimmed = row.sc?.trim()
  return {
    title: row.title,
    singer: row.singer ?? '',
    lang: row.lang ?? '',
    genre: row.genre ?? '',
    ...(scTrimmed && scTrimmed !== '0' ? { sc: scTrimmed } : {}),
    ...(nonEmpty(row.paid) ? { paid: row.paid.trim() } : {}),
    ...(nonEmpty(row.remark) ? { remark: row.remark.trim() } : {}),
    ...(nonEmpty(row.video) ? { video: row.video.trim() } : {})
  }
}

export interface BuildPublishedConfigParams {
  streamer: StreamerRow
  accountUid: string
  aliases: string[]
  /** 兼容旧调用方单图入参；若传入 activeDesktopBg / activeMobileBg 则优先使用对应槽位 */
  activeBg?: BackgroundImageRow | null
  activeDesktopBg?: BackgroundImageRow | null
  activeMobileBg?: BackgroundImageRow | null
  publicBaseUrl: string
  /** 覆盖 bg 链接（用于管理后台草稿预览指向鉴权文件接口） */
  bgUrlOverride?: { desktop?: string; mobile?: string }
}

/**
 * 将主播记录与派生字段投影为观众侧 config.json（v1 契约）。
 */
export function buildPublishedConfig(params: BuildPublishedConfigParams): PublishedConfig {
  const { streamer, accountUid, aliases, activeBg, publicBaseUrl, bgUrlOverride } = params
  const desktopBg = params.activeDesktopBg !== undefined ? params.activeDesktopBg : (activeBg ?? null)
  const mobileBg = params.activeMobileBg !== undefined ? params.activeMobileBg : (activeBg ?? null)
  const uid = accountUid.trim()
  const liveroomId = streamer.liveroomId?.trim()
  const avatarLinkTarget: AvatarLinkTarget = streamer.avatarLinkTarget === 'profile' ? 'profile' : 'live'

  const desktopUrl =
    bgUrlOverride?.desktop ??
    (desktopBg ? formatBgUrl(publicBaseUrl, streamer.id, desktopBg.hash, 'desktop') : undefined)
  const mobileUrl =
    bgUrlOverride?.mobile ?? (mobileBg ? formatBgUrl(publicBaseUrl, streamer.id, mobileBg.hash, 'mobile') : undefined)
  const bg =
    desktopUrl || mobileUrl
      ? { ...(mobileUrl ? { mobile: mobileUrl } : {}), ...(desktopUrl ? { desktop: desktopUrl } : {}) }
      : undefined

  const config: PublishedConfig = {
    title: streamer.title.trim(),
    ...(nonEmpty(streamer.subtitle) ? { subtitle: streamer.subtitle.trim() } : {}),
    ...(nonEmpty(streamer.avatar) ? { avatar: streamer.avatar.trim() } : {}),
    ...(streamer.avatarManual === 1 ? { avatarManual: true } : {}),
    ...(avatarLinkTarget === 'profile' ? { avatarLinkTarget: 'profile' } : {}),
    ...(streamer.mobileCols === 2 ? { mobileCols: 2 } : {}),
    ...(bg ? { bg } : {}),
    ...(nonEmpty(streamer.orderTemplate) ? { orderTemplate: streamer.orderTemplate.trim() } : {}),
    ...(nonEmpty(streamer.emptyFieldText) ? { emptyFieldText: streamer.emptyFieldText.trim() } : {}),
    uid,
    userProfileUrl: `https://space.bilibili.com/${uid}`,
    ...(nonEmpty(liveroomId)
      ? {
          liveroomId,
          liveUrl: `https://live.bilibili.com/${liveroomId}`
        }
      : {}),
    ...(nonEmpty(streamer.favicon) ? { favicon: streamer.favicon.trim() } : {}),
    ...(nonEmpty(streamer.theme) ? { theme: streamer.theme.trim() } : {}),
    ...(streamer.themeForced === 1 ? { themeForced: true } : {}),
    ...(aliases.length > 0 ? { aliases } : {}),
    ...(nonEmpty(streamer.songsUpdatedAt) ? { songsUpdatedAt: streamer.songsUpdatedAt.trim() } : {})
  }

  return config
}
