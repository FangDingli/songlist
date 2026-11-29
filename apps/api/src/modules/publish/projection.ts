import type { PublishedConfig, PublishedSong } from '@songlist/shared'
import type { BackgroundImageRow, SongRow, StreamerRow } from '../../db/schema'
import { formatBgUrl } from '../streamers/service'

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
    ...(nonEmpty(row.video) ? { video: row.video.trim() } : {}),
  }
}

export interface BuildPublishedConfigParams {
  streamer: StreamerRow
  accountUid: string
  aliases: string[]
  activeBg: BackgroundImageRow | null
  publicBaseUrl: string
}

/**
 * 将主播记录与派生字段投影为观众侧 config.json（v1 契约）。
 */
export function buildPublishedConfig(params: BuildPublishedConfigParams): PublishedConfig {
  const { streamer, accountUid, aliases, activeBg, publicBaseUrl } = params
  const uid = accountUid.trim()
  const liveroomId = streamer.liveroomId?.trim()

  const config: PublishedConfig = {
    title: streamer.title.trim(),
    ...(nonEmpty(streamer.subtitle) ? { subtitle: streamer.subtitle.trim() } : {}),
    ...(nonEmpty(streamer.avatar) ? { avatar: streamer.avatar.trim() } : {}),
    ...(streamer.avatarManual === 1 ? { avatarManual: true } : {}),
    ...(streamer.mobileCols === 2 ? { mobileCols: 2 } : {}),
    ...(activeBg
      ? {
          bg: {
            mobile: formatBgUrl(publicBaseUrl, streamer.id, activeBg.hash, 'mobile'),
            desktop: formatBgUrl(publicBaseUrl, streamer.id, activeBg.hash, 'desktop'),
          },
        }
      : {}),
    ...(nonEmpty(streamer.orderTemplate) ? { orderTemplate: streamer.orderTemplate.trim() } : {}),
    uid,
    userProfileUrl: `https://space.bilibili.com/${uid}`,
    ...(nonEmpty(liveroomId)
      ? {
          liveroomId,
          liveUrl: `https://live.bilibili.com/${liveroomId}`,
        }
      : {}),
    ...(nonEmpty(streamer.favicon) ? { favicon: streamer.favicon.trim() } : {}),
    ...(nonEmpty(streamer.theme) ? { theme: streamer.theme.trim() } : {}),
    ...(streamer.themeForced === 1 ? { themeForced: true } : {}),
    ...(aliases.length > 0 ? { aliases } : {}),
    ...(nonEmpty(streamer.songsUpdatedAt) ? { songsUpdatedAt: streamer.songsUpdatedAt.trim() } : {}),
  }

  return config
}
