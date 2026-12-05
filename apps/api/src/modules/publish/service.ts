import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { ManifestEntry, PublishedConfig, PublishedSong } from '@songlist/shared'
import { asc, eq, inArray, sql } from 'drizzle-orm'
import { accounts, songs, streamerAliases, streamers, type AccountRow } from '../../db/schema'
import type { AppDeps } from '../../deps'
import { AppError, isAppError } from '../../lib/errors'
import { tryGlobalPublishLock, tryStreamerLock } from '../../lib/lock'
import { nowIso } from '../../lib/time'
import type { PublishFile } from '../../publish/targets'
import { insertAudit } from '../audit/service'
import { createSongBackupIfChanged } from '../backups/service'
import { resolveActiveBackgrounds } from '../streamers/service'
import { buildManifestForPublish } from './manifest'
import { buildPublishedConfig, projectSong } from './projection'

const NO_CACHE = 'public, max-age=0, must-revalidate'
const IMMUTABLE = 'public, max-age=31536000, immutable'

export interface PublishStreamerResult {
  streamerId: string
  publishedRev: number
  songCount: number
  publishedAt: string
  publicBaseUrl: string
  unchanged: boolean
}

export interface PublishAllItemResult {
  streamerId: string
  ok: boolean
  publishedRev?: number
  error?: string
}

function validateBeforeWrite(params: {
  config: PublishedConfig
  songsJson: PublishedSong[]
  manifest: ManifestEntry[]
  configStr: string
  songsStr: string
  manifestStr: string
}): void {
  const { config, songsJson, manifest, configStr, songsStr, manifestStr } = params
  if (songsJson.length === 0) {
    throw new AppError('PUBLISH_BLOCKED_EMPTY', 422, '歌单为空，不能发布')
  }
  if (!config.title.trim()) {
    throw new AppError('VALIDATION_ERROR', 422, '歌单标题不能为空')
  }
  if (!config.uid.trim()) {
    throw new AppError('VALIDATION_ERROR', 422, '关联账号 UID 不能为空')
  }
  // 产物可解析性自检
  JSON.parse(configStr)
  JSON.parse(songsStr)
  const parsedManifest = JSON.parse(manifestStr) as unknown
  if (
    !Array.isArray(parsedManifest) ||
    parsedManifest.length !== manifest.length ||
    parsedManifest.some(item => !item || typeof item !== 'object' || !('id' in item) || !('config' in item))
  ) {
    throw new AppError('INTERNAL', 500, '发布清单自检失败')
  }
}

export async function publishStreamer(
  deps: AppDeps,
  streamerId: string,
  actor: Pick<AccountRow, 'id' | 'role'> | null,
  ip: string | null,
  opts: { skipRateLimit?: boolean } = {}
): Promise<PublishStreamerResult> {
  if (!opts.skipRateLimit) {
    deps.rateLimiter.publish(streamerId)
  }

  return tryStreamerLock(streamerId, 'PUBLISH_LOCKED', '该主播正在发布或执行写操作', async () => {
    const startedAt = Date.now()
    const row = deps.db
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

    const { streamer, accountUid } = row
    const startRev = streamer.dataRev
    const prevPublishedRev = streamer.publishedRev

    const allSongs = deps.db.select().from(songs).where(eq(songs.streamerId, streamerId)).all()
    const activeSongs = allSongs.filter(s => !s.deletedAt).sort((a, b) => a.position - b.position || a.id - b.id)

    if (activeSongs.length === 0) {
      throw new AppError('PUBLISH_BLOCKED_EMPTY', 422, '歌单为空，不能发布')
    }
    if (!streamer.title.trim()) {
      throw new AppError('VALIDATION_ERROR', 422, '歌单标题不能为空，请先完善站点配置')
    }

    const { desktop: activeDesktopBg, mobile: activeMobileBg } = resolveActiveBackgrounds(deps.db, streamerId)

    const bgFiles: PublishFile[] = []
    if (activeMobileBg) {
      const mobileFullPath = join(deps.env.UPLOAD_DIR, activeMobileBg.mobilePath)
      if (!activeMobileBg.mobilePath || !existsSync(mobileFullPath)) {
        throw new AppError('CONFLICT', 409, '当前窄屏背景图优化文件缺失，请重新上传背景图')
      }
      const mobileBytes = await Bun.file(mobileFullPath).arrayBuffer()
      bgFiles.push({
        path: `bg/${streamerId}/${activeMobileBg.hash}-mobile.webp`,
        content: new Uint8Array(mobileBytes),
        contentType: 'image/webp',
        cacheControl: IMMUTABLE
      })
    }
    if (activeDesktopBg) {
      const desktopFullPath = join(deps.env.UPLOAD_DIR, activeDesktopBg.desktopPath)
      if (!activeDesktopBg.desktopPath || !existsSync(desktopFullPath)) {
        throw new AppError('CONFLICT', 409, '当前宽屏背景图优化文件缺失，请重新上传背景图')
      }
      const desktopBytes = await Bun.file(desktopFullPath).arrayBuffer()
      bgFiles.push({
        path: `bg/${streamerId}/${activeDesktopBg.hash}-desktop.webp`,
        content: new Uint8Array(desktopBytes),
        contentType: 'image/webp',
        cacheControl: IMMUTABLE
      })
    }

    // 发布前自动备份歌曲表行（每主播最多 2 条，hash 去重）
    createSongBackupIfChanged(deps.db, streamerId, allSongs)

    const aliases = deps.db
      .select({ aliasDisplay: streamerAliases.aliasDisplay })
      .from(streamerAliases)
      .where(eq(streamerAliases.streamerId, streamerId))
      .orderBy(sql`rowid ASC`)
      .all()
      .map(a => a.aliasDisplay)

    const publicBaseUrl = deps.publishTarget.publicBaseUrl()
    const config = buildPublishedConfig({
      streamer,
      accountUid,
      aliases,
      activeDesktopBg,
      activeMobileBg,
      publicBaseUrl
    })
    const songsJson = activeSongs.map(projectSong)
    const manifest = buildManifestForPublish(deps.db, streamerId, config)

    const configStr = JSON.stringify(config, null, 2)
    const songsStr = JSON.stringify(songsJson, null, 2)
    const manifestStr = JSON.stringify(manifest, null, 2)

    validateBeforeWrite({
      config,
      songsJson,
      manifest,
      configStr,
      songsStr,
      manifestStr
    })

    const files: PublishFile[] = [
      ...bgFiles,
      {
        path: `streamers/${streamerId}/config.json`,
        content: configStr,
        contentType: 'application/json; charset=utf-8',
        cacheControl: NO_CACHE
      },
      {
        path: `streamers/${streamerId}/songs.json`,
        content: songsStr,
        contentType: 'application/json; charset=utf-8',
        cacheControl: NO_CACHE
      },
      {
        path: 'streamers.json',
        content: manifestStr,
        contentType: 'application/json; charset=utf-8',
        cacheControl: NO_CACHE
      }
    ]

    const writeResult = await deps.publishTarget.write(files)

    const publishedAt = nowIso()
    const durationMs = Date.now() - startedAt

    deps.db.transaction(tx => {
      tx.update(streamers)
        .set({
          publishedRev: startRev,
          publishedConfigJson: JSON.stringify(config),
          lastPublishedAt: publishedAt,
          updatedAt: publishedAt
        })
        .where(eq(streamers.id, streamerId))
        .run()

      insertAudit(tx, {
        actorId: actor?.id ?? null,
        actorRole: (actor?.role as 'user' | 'admin' | undefined) ?? 'system',
        action: 'published',
        targetType: 'streamer',
        targetId: streamerId,
        detail: {
          publishedRev: startRev,
          songCount: activeSongs.length,
          durationMs
        },
        ip
      })
    })

    return {
      streamerId,
      publishedRev: startRev,
      songCount: activeSongs.length,
      publishedAt,
      publicBaseUrl: writeResult.publicBaseUrl || '/',
      unchanged: prevPublishedRev > 0 && startRev === prevPublishedRev
    }
  })
}

export async function publishAllStreamers(
  deps: AppDeps,
  actor: Pick<AccountRow, 'id' | 'role'> | null,
  ip: string | null,
  streamerIds?: string[]
): Promise<{ results: PublishAllItemResult[]; failed: string[] }> {
  return tryGlobalPublishLock(async () => {
    const query = deps.db
      .select({ id: streamers.id })
      .from(streamers)
      .orderBy(sql`${streamers.displayOrder} IS NULL`, asc(streamers.displayOrder), asc(streamers.id))

    const list =
      streamerIds && streamerIds.length > 0 ? query.where(inArray(streamers.id, streamerIds)).all() : query.all()

    const results: PublishAllItemResult[] = []
    const failed: string[] = []

    for (const item of list) {
      try {
        const res = await publishStreamer(deps, item.id, actor, ip, { skipRateLimit: true })
        results.push({ streamerId: item.id, ok: true, publishedRev: res.publishedRev })
      } catch (err) {
        const code = isAppError(err) ? err.code : 'INTERNAL'
        results.push({ streamerId: item.id, ok: false, error: code })
        failed.push(item.id)
      }
    }

    return { results, failed }
  })
}
