import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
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
import { buildManifestExcluding, buildManifestForPublish } from './manifest'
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

export interface UnpublishStreamerResult {
  streamerId: string
  unpublished: boolean
  alreadyUnpublished: boolean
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
        accountUid: accounts.uid,
        accountStatus: accounts.status
      })
      .from(streamers)
      .innerJoin(accounts, eq(streamers.accountId, accounts.id))
      .where(eq(streamers.id, streamerId))
      .get()

    if (!row) {
      throw new AppError('NOT_FOUND', 404, '主播不存在')
    }

    const { streamer, accountUid, accountStatus } = row
    if (accountStatus === 'disabled') {
      throw new AppError('ACCOUNT_DISABLED', 409, '该主播账号已禁用，请先启用账号后再发布')
    }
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

/**
 * 同步撤下指定主播在发布目标中的静态文件，并重写不含该主播的 streamers.json。
 * 调用方需持有全局发布锁与主播锁。
 */
export async function purgePublishedStreamerAssets(deps: AppDeps, streamerId: string): Promise<void> {
  const manifest = buildManifestExcluding(deps.db, streamerId)
  const manifestStr = JSON.stringify(manifest, null, 2)
  const updateFiles: PublishFile[] = [
    {
      path: 'streamers.json',
      content: manifestStr,
      contentType: 'application/json; charset=utf-8',
      cacheControl: NO_CACHE
    }
  ]
  const removePaths = [`streamers/${streamerId}`, `bg/${streamerId}`]

  if (deps.publishTarget.remove) {
    await deps.publishTarget.remove(removePaths, updateFiles)
  } else {
    await deps.publishTarget.write(updateFiles)
    await Promise.all(
      removePaths.map(rel => rm(join(deps.env.PUBLISH_DIR, rel), { recursive: true, force: true }).catch(() => {}))
    )
  }
}

/**
 * 下线主播观众端页面：保留数据库中的歌单与配置，仅从 streamers.json 与静态发布目标撤下该主播产物。
 */
export async function unpublishStreamer(
  deps: AppDeps,
  streamerId: string,
  actor: Pick<AccountRow, 'id' | 'role'> | null,
  ip: string | null
): Promise<UnpublishStreamerResult> {
  return tryGlobalPublishLock(() =>
    tryStreamerLock(streamerId, 'PUBLISH_LOCKED', '该主播正在发布或执行写操作', async () => {
      const streamer = deps.db.select().from(streamers).where(eq(streamers.id, streamerId)).get()
      if (!streamer) {
        throw new AppError('NOT_FOUND', 404, '主播不存在')
      }

      if (streamer.publishedRev === 0) {
        // 清理可能残留的本地静态目录，无需触发远程推送
        await rm(join(deps.env.PUBLISH_DIR, 'streamers', streamerId), { recursive: true, force: true }).catch(() => {})
        await rm(join(deps.env.PUBLISH_DIR, 'bg', streamerId), { recursive: true, force: true }).catch(() => {})
        return {
          streamerId,
          unpublished: false,
          alreadyUnpublished: true
        }
      }

      const prevPublishedRev = streamer.publishedRev
      await purgePublishedStreamerAssets(deps, streamerId)

      const now = nowIso()
      deps.db.transaction(tx => {
        tx.update(streamers)
          .set({
            publishedRev: 0,
            publishedConfigJson: null,
            lastPublishedAt: null,
            updatedAt: now
          })
          .where(eq(streamers.id, streamerId))
          .run()

        insertAudit(tx, {
          actorId: actor?.id ?? null,
          actorRole: (actor?.role as 'user' | 'admin' | undefined) ?? 'system',
          action: 'account_changed',
          targetType: 'streamer',
          targetId: streamerId,
          detail: {
            change: 'unpublish_streamer',
            streamerId,
            prevPublishedRev
          },
          ip
        })
      })

      return {
        streamerId,
        unpublished: true,
        alreadyUnpublished: false
      }
    })
  )
}

export async function publishAllStreamers(
  deps: AppDeps,
  actor: Pick<AccountRow, 'id' | 'role'> | null,
  ip: string | null,
  streamerIds?: string[]
): Promise<{ results: PublishAllItemResult[]; failed: string[] }> {
  return tryGlobalPublishLock(async () => {
    const baseQuery = deps.db
      .select({ id: streamers.id })
      .from(streamers)
      .innerJoin(accounts, eq(streamers.accountId, accounts.id))
      .orderBy(sql`${streamers.displayOrder} IS NULL`, asc(streamers.displayOrder), asc(streamers.id))

    // 默认「发布全部」自动跳过已禁用账号的主播；若显式指定 streamerIds 则逐个校验并报告状态
    const list =
      streamerIds && streamerIds.length > 0
        ? baseQuery.where(inArray(streamers.id, streamerIds)).all()
        : baseQuery.where(eq(accounts.status, 'active')).all()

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
