import { existsSync } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { and, eq, sql } from 'drizzle-orm'
import { backgroundImages, streamers, type BackgroundImageRow } from '../../db/schema'
import type { AppDeps } from '../../deps'
import { AppError } from '../../lib/errors'
import { sha256File } from '../../lib/hash'
import { withLock, withStreamerLock } from '../../lib/lock'
import { bumpDataRev } from '../../lib/rev'
import { nowIso } from '../../lib/time'
import { toBackgroundDto, type BackgroundDto } from '../streamers/service'

const MAX_PIXELS = 4096 * 4096
const ALLOWED_FORMATS = new Set(['jpeg', 'png', 'webp'])

function extFromFormat(format: string): string {
  if (format === 'jpeg') return 'jpg'
  return format
}

async function moveOriginalToArchive(uploadDir: string, streamerId: string, originalRelPath: string): Promise<void> {
  const src = join(uploadDir, originalRelPath)
  if (!existsSync(src)) return
  const dest = join(uploadDir, `streamers/${streamerId}/backgrounds/archive/${basename(originalRelPath)}`)
  await mkdir(dirname(dest), { recursive: true })
  try {
    await rename(src, dest)
  } catch {
    /* 归档移动失败不影响数据库事务结果，留待后续清理 */
  }
}

function mapImageError(err: unknown): AppError {
  const code = (err as { code?: string })?.code
  if (code === 'ERR_IMAGE_TOO_MANY_PIXELS') {
    return new AppError('IMAGE_TOO_LARGE', 413, '图片像素超过 4096×4096 上限')
  }
  if (code === 'ERR_IMAGE_UNKNOWN_FORMAT' || code === 'ERR_IMAGE_FORMAT_UNSUPPORTED') {
    return new AppError('UNSUPPORTED_MEDIA_TYPE', 415, '不支持的图片格式，仅接受 JPEG/PNG/WebP')
  }
  return new AppError('IMAGE_INVALID', 422, '图片解码失败或文件已损坏')
}

export async function uploadBackground(
  deps: AppDeps,
  streamerId: string,
  accountId: number,
  file: Blob,
): Promise<{ background: BackgroundDto; dataRev: number; unchanged?: boolean }> {
  deps.rateLimiter.uploadBackground(accountId)

  const maxBytes = deps.env.MAX_IMAGE_MB * 1024 * 1024
  if (file.size === 0) {
    throw new AppError('IMAGE_INVALID', 422, '上传图片为空')
  }
  if (file.size > maxBytes) {
    throw new AppError('IMAGE_TOO_LARGE', 413, `图片大小不能超过 ${deps.env.MAX_IMAGE_MB}MB`)
  }

  return withStreamerLock(streamerId, () =>
    // 1C1G 环境下全局串行执行图片编解码，避免并发大图引发 OOM
    withLock('image:process', async () => {
      await mkdir(deps.env.TMP_DIR, { recursive: true })
      const tmpPath = join(deps.env.TMP_DIR, `bg-${crypto.randomUUID()}`)
      let writtenOriginalFull: string | null = null
      let writtenMobileFull: string | null = null
      let writtenDesktopFull: string | null = null

      try {
        const bytesBuf = new Uint8Array(await file.arrayBuffer())
        if (bytesBuf.byteLength > maxBytes) {
          throw new AppError('IMAGE_TOO_LARGE', 413, `图片大小不能超过 ${deps.env.MAX_IMAGE_MB}MB`)
        }
        await Bun.write(tmpPath, bytesBuf)

        let meta: { width: number; height: number; format: string }
        try {
          meta = await new Bun.Image(tmpPath, { maxPixels: MAX_PIXELS, autoOrient: true }).metadata()
        } catch (err) {
          throw mapImageError(err)
        }

        if (!ALLOWED_FORMATS.has(meta.format)) {
          throw new AppError('UNSUPPORTED_MEDIA_TYPE', 415, '仅支持 JPEG / PNG / WebP 静态图片')
        }
        if (meta.width * meta.height > MAX_PIXELS) {
          throw new AppError('IMAGE_TOO_LARGE', 413, '图片像素超过 4096×4096 上限')
        }

        const originalHash = await sha256File(tmpPath)
        const existingActive = deps.db
          .select()
          .from(backgroundImages)
          .where(and(eq(backgroundImages.streamerId, streamerId), eq(backgroundImages.status, 'active')))
          .get()

        if (existingActive?.hash === originalHash) {
          const curRev = deps.db
            .select({ dataRev: streamers.dataRev })
            .from(streamers)
            .where(eq(streamers.id, streamerId))
            .get()!.dataRev
          return {
            background: toBackgroundDto(existingActive, deps.publishTarget.publicBaseUrl()),
            dataRev: curRev,
            unchanged: true,
          }
        }

        // 写正式目录前校验主播原图配额，避免超限残留孤儿文件
        const quotaBytes = deps.env.MAX_STREAMER_UPLOAD_MB * 1024 * 1024
        const usedRow = deps.db
          .select({ total: sql<number>`coalesce(sum(${backgroundImages.bytes}), 0)` })
          .from(backgroundImages)
          .where(eq(backgroundImages.streamerId, streamerId))
          .get()
        const usedBytes = Number(usedRow?.total ?? 0)
        if (usedBytes + bytesBuf.byteLength > quotaBytes) {
          throw new AppError(
            'QUOTA_EXCEEDED',
            422,
            `原图总量已超过 ${deps.env.MAX_STREAMER_UPLOAD_MB}MB 配额限制`,
          )
        }

        const uuid = crypto.randomUUID()
        const ext = extFromFormat(meta.format)
        const originalPath = `streamers/${streamerId}/backgrounds/original/${uuid}.${ext}`
        const mobilePath = `streamers/${streamerId}/backgrounds/optimized/${originalHash}-mobile.webp`
        const desktopPath = `streamers/${streamerId}/backgrounds/optimized/${originalHash}-desktop.webp`

        const originalFull = join(deps.env.UPLOAD_DIR, originalPath)
        const mobileFull = join(deps.env.UPLOAD_DIR, mobilePath)
        const desktopFull = join(deps.env.UPLOAD_DIR, desktopPath)

        await mkdir(dirname(originalFull), { recursive: true })
        await mkdir(dirname(mobileFull), { recursive: true })

        await Bun.write(originalFull, bytesBuf)
        writtenOriginalFull = originalFull

        let mobileSize: number
        let desktopSize: number
        try {
          mobileSize = await new Bun.Image(tmpPath, { maxPixels: MAX_PIXELS, autoOrient: true })
            .resize(1080, 1080, { fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 45 })
            .write(mobileFull)
          writtenMobileFull = mobileFull

          desktopSize = await new Bun.Image(tmpPath, { maxPixels: MAX_PIXELS, autoOrient: true })
            .resize(1920, 1920, { fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 50 })
            .write(desktopFull)
          writtenDesktopFull = desktopFull
        } catch (err) {
          if (writtenOriginalFull) await rm(writtenOriginalFull, { force: true }).catch(() => {})
          if (writtenMobileFull) await rm(writtenMobileFull, { force: true }).catch(() => {})
          if (writtenDesktopFull) await rm(writtenDesktopFull, { force: true }).catch(() => {})
          throw mapImageError(err)
        }

        const now = nowIso()
        const { inserted, dataRev } = deps.db.transaction((tx) => {
          tx.update(backgroundImages)
            .set({ status: 'archived', replacedAt: now })
            .where(and(eq(backgroundImages.streamerId, streamerId), eq(backgroundImages.status, 'active')))
            .run()

          const row = tx
            .insert(backgroundImages)
            .values({
              streamerId,
              originalPath,
              mobilePath,
              desktopPath,
              hash: originalHash,
              mime: meta.format,
              width: meta.width,
              height: meta.height,
              bytes: bytesBuf.byteLength,
              optimizedBytes: mobileSize + desktopSize,
              status: 'active',
              createdAt: now,
            })
            .returning()
            .get()

          bumpDataRev(tx, streamerId)

          const rev = tx
            .select({ dataRev: streamers.dataRev })
            .from(streamers)
            .where(eq(streamers.id, streamerId))
            .get()!.dataRev

          return { inserted: row as BackgroundImageRow, dataRev: rev }
        })

        if (existingActive) {
          await moveOriginalToArchive(deps.env.UPLOAD_DIR, streamerId, existingActive.originalPath)
        }

        return {
          background: toBackgroundDto(inserted, deps.publishTarget.publicBaseUrl()),
          dataRev,
        }
      } finally {
        await rm(tmpPath, { force: true }).catch(() => {})
      }
    }),
  )
}

/** 移除当前背景图：仅将 active 标 archived、递增 data_rev，不物理删除文件、不写审计 */
export async function deleteBackground(deps: AppDeps, streamerId: string): Promise<void> {
  return withStreamerLock(streamerId, async () => {
    const existingActive = deps.db
      .select()
      .from(backgroundImages)
      .where(and(eq(backgroundImages.streamerId, streamerId), eq(backgroundImages.status, 'active')))
      .get()

    if (!existingActive) return

    const now = nowIso()
    deps.db.transaction((tx) => {
      tx.update(backgroundImages)
        .set({ status: 'archived', replacedAt: now })
        .where(eq(backgroundImages.id, existingActive.id))
        .run()
      bumpDataRev(tx, streamerId)
    })

    await moveOriginalToArchive(deps.env.UPLOAD_DIR, streamerId, existingActive.originalPath)
  })
}
