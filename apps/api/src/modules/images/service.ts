import { existsSync } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { BackgroundSlot } from '@songlist/shared'
import { and, eq, sql } from 'drizzle-orm'
import { backgroundImages, streamers, type BackgroundImageRow } from '../../db/schema'
import type { AppDeps } from '../../deps'
import { AppError } from '../../lib/errors'
import { sha256File } from '../../lib/hash'
import { withLock, withStreamerLock } from '../../lib/lock'
import { bumpDataRev } from '../../lib/rev'
import { nowIso } from '../../lib/time'
import {
  resolveActiveBackgrounds,
  toBackgroundDto,
  toBackgroundSlotsDto,
  type BackgroundDto,
  type BackgroundSlotsDto
} from '../streamers/service'

const MAX_PIXELS = 4096 * 4096
const ALLOWED_FORMATS = new Set(['jpeg', 'png', 'webp'])

const MIME_BY_FORMAT: Record<string, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp'
}

function extFromFormat(format: string): string {
  if (format === 'jpeg') return 'jpg'
  return format
}

async function moveOriginalToArchive(uploadDir: string, streamerId: string, originalRelPath: string): Promise<void> {
  if (!originalRelPath) return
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
  slot: BackgroundSlot = 'both'
): Promise<{ background: BackgroundDto; backgrounds: BackgroundSlotsDto; dataRev: number; unchanged?: boolean }> {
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
        const baseUrl = deps.publishTarget.publicBaseUrl()
        const current = resolveActiveBackgrounds(deps.db, streamerId)

        // 同槽位重复上传相同原图直接返回 200 unchanged
        const matchedExisting =
          slot === 'both'
            ? current.all.find(r => r.slot === 'both' && r.hash === originalHash)
            : slot === 'desktop'
              ? current.desktop?.hash === originalHash
                ? current.desktop
                : null
              : current.mobile?.hash === originalHash
                ? current.mobile
                : null

        if (matchedExisting) {
          const curRev = deps.db
            .select({ dataRev: streamers.dataRev })
            .from(streamers)
            .where(eq(streamers.id, streamerId))
            .get()!.dataRev
          const primary = current.desktop ?? current.mobile ?? matchedExisting
          return {
            background: toBackgroundDto(primary, baseUrl, { desktop: current.desktop, mobile: current.mobile }),
            backgrounds: toBackgroundSlotsDto(current.desktop, current.mobile, baseUrl),
            dataRev: curRev,
            unchanged: true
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
          throw new AppError('QUOTA_EXCEEDED', 422, `原图总量已超过 ${deps.env.MAX_STREAMER_UPLOAD_MB}MB 配额限制`)
        }

        const uuid = crypto.randomUUID()
        const ext = extFromFormat(meta.format)
        const originalPath = `streamers/${streamerId}/backgrounds/original/${uuid}.${ext}`
        const needMobile = slot === 'both' || slot === 'mobile'
        const needDesktop = slot === 'both' || slot === 'desktop'
        const mobilePath = needMobile ? `streamers/${streamerId}/backgrounds/optimized/${originalHash}-mobile.webp` : ''
        const desktopPath = needDesktop
          ? `streamers/${streamerId}/backgrounds/optimized/${originalHash}-desktop.webp`
          : ''

        const originalFull = join(deps.env.UPLOAD_DIR, originalPath)
        const mobileFull = needMobile ? join(deps.env.UPLOAD_DIR, mobilePath) : null
        const desktopFull = needDesktop ? join(deps.env.UPLOAD_DIR, desktopPath) : null

        await mkdir(dirname(originalFull), { recursive: true })
        if (mobileFull) await mkdir(dirname(mobileFull), { recursive: true })
        if (desktopFull) await mkdir(dirname(desktopFull), { recursive: true })

        await Bun.write(originalFull, bytesBuf)
        writtenOriginalFull = originalFull

        let mobileSize = 0
        let desktopSize = 0
        try {
          if (mobileFull) {
            mobileSize = await new Bun.Image(tmpPath, { maxPixels: MAX_PIXELS, autoOrient: true })
              .resize(1080, slot === 'mobile' ? 1920 : 1080, { fit: 'inside', withoutEnlargement: true })
              .webp({ quality: slot === 'mobile' ? 50 : 45 })
              .write(mobileFull)
            writtenMobileFull = mobileFull
          }

          if (desktopFull) {
            desktopSize = await new Bun.Image(tmpPath, { maxPixels: MAX_PIXELS, autoOrient: true })
              .resize(1920, 1920, { fit: 'inside', withoutEnlargement: true })
              .webp({ quality: 50 })
              .write(desktopFull)
            writtenDesktopFull = desktopFull
          }
        } catch (err) {
          if (writtenOriginalFull) await rm(writtenOriginalFull, { force: true }).catch(() => {})
          if (writtenMobileFull) await rm(writtenMobileFull, { force: true }).catch(() => {})
          if (writtenDesktopFull) await rm(writtenDesktopFull, { force: true }).catch(() => {})
          throw mapImageError(err)
        }

        const now = nowIso()
        const toArchiveOriginals: string[] = []

        const { inserted, dataRev } = deps.db.transaction(tx => {
          if (slot === 'both') {
            for (const old of current.all) {
              toArchiveOriginals.push(old.originalPath)
            }
            tx.update(backgroundImages)
              .set({ status: 'archived', replacedAt: now })
              .where(and(eq(backgroundImages.streamerId, streamerId), eq(backgroundImages.status, 'active')))
              .run()
          } else {
            // 仅替换指定槽位：若存在旧的 both 记录，拆分保留另一端槽位，避免上传宽屏图把窄屏图清掉
            const oldSame = current.all.find(r => r.slot === slot)
            if (oldSame) {
              toArchiveOriginals.push(oldSame.originalPath)
              tx.update(backgroundImages)
                .set({ status: 'archived', replacedAt: now })
                .where(eq(backgroundImages.id, oldSame.id))
                .run()
            }
            const oldBoth = current.all.find(r => r.slot === 'both')
            if (oldBoth) {
              const keepSlot: BackgroundSlot = slot === 'desktop' ? 'mobile' : 'desktop'
              const keepSlotAlreadyExists = current.all.some(r => r.slot === keepSlot)
              if (keepSlotAlreadyExists) {
                toArchiveOriginals.push(oldBoth.originalPath)
                tx.update(backgroundImages)
                  .set({ status: 'archived', replacedAt: now })
                  .where(eq(backgroundImages.id, oldBoth.id))
                  .run()
              } else {
                tx.update(backgroundImages).set({ slot: keepSlot }).where(eq(backgroundImages.id, oldBoth.id)).run()
              }
            }
          }

          const row = tx
            .insert(backgroundImages)
            .values({
              streamerId,
              slot,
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
              createdAt: now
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

        for (const origPath of toArchiveOriginals) {
          await moveOriginalToArchive(deps.env.UPLOAD_DIR, streamerId, origPath)
        }

        const updatedActive = resolveActiveBackgrounds(deps.db, streamerId)
        return {
          background: toBackgroundDto(inserted, baseUrl, {
            desktop: updatedActive.desktop,
            mobile: updatedActive.mobile
          }),
          backgrounds: toBackgroundSlotsDto(updatedActive.desktop, updatedActive.mobile, baseUrl),
          dataRev
        }
      } finally {
        await rm(tmpPath, { force: true }).catch(() => {})
      }
    })
  )
}

/** 移除背景图：支持按槽位（desktop / mobile）或全量（all）归档留存，不物理删除文件、不写审计 */
export async function deleteBackground(
  deps: AppDeps,
  streamerId: string,
  slot: 'all' | 'desktop' | 'mobile' = 'all'
): Promise<void> {
  return withStreamerLock(streamerId, async () => {
    const current = resolveActiveBackgrounds(deps.db, streamerId)
    if (current.all.length === 0) return

    const now = nowIso()
    const toArchiveOriginals: string[] = []
    let changed = false

    deps.db.transaction(tx => {
      if (slot === 'all') {
        for (const old of current.all) toArchiveOriginals.push(old.originalPath)
        tx.update(backgroundImages)
          .set({ status: 'archived', replacedAt: now })
          .where(and(eq(backgroundImages.streamerId, streamerId), eq(backgroundImages.status, 'active')))
          .run()
        changed = true
      } else {
        const oldSame = current.all.find(r => r.slot === slot)
        if (oldSame) {
          toArchiveOriginals.push(oldSame.originalPath)
          tx.update(backgroundImages)
            .set({ status: 'archived', replacedAt: now })
            .where(eq(backgroundImages.id, oldSame.id))
            .run()
          changed = true
        }
        const oldBoth = current.all.find(r => r.slot === 'both')
        if (oldBoth) {
          const keepSlot: BackgroundSlot = slot === 'desktop' ? 'mobile' : 'desktop'
          const keepExists = current.all.some(r => r.slot === keepSlot)
          if (keepExists) {
            toArchiveOriginals.push(oldBoth.originalPath)
            tx.update(backgroundImages)
              .set({ status: 'archived', replacedAt: now })
              .where(eq(backgroundImages.id, oldBoth.id))
              .run()
          } else {
            tx.update(backgroundImages).set({ slot: keepSlot }).where(eq(backgroundImages.id, oldBoth.id)).run()
          }
          changed = true
        }
      }

      if (changed) {
        bumpDataRev(tx, streamerId)
      }
    })

    for (const origPath of toArchiveOriginals) {
      await moveOriginalToArchive(deps.env.UPLOAD_DIR, streamerId, origPath)
    }
  })
}

export type BackgroundFileVariant = 'desktop' | 'mobile' | 'desktop-original' | 'mobile-original'

/** 读取当前主播已上传背景图的本地文件（供后台缩略图、在线裁剪与未发布草稿预览使用） */
export function resolveBackgroundFile(
  deps: AppDeps,
  streamerId: string,
  variant: BackgroundFileVariant
): { fullPath: string; contentType: string } {
  const { desktop, mobile } = resolveActiveBackgrounds(deps.db, streamerId)
  const isDesktop = variant === 'desktop' || variant === 'desktop-original'
  const row = isDesktop ? desktop : mobile
  if (!row) {
    throw new AppError('NOT_FOUND', 404, '尚未上传对应背景图')
  }

  const isOriginal = variant.endsWith('-original')
  const relPath = isOriginal ? row.originalPath : isDesktop ? row.desktopPath : row.mobilePath
  if (!relPath) {
    throw new AppError('NOT_FOUND', 404, '背景图文件不存在')
  }

  const fullPath = join(deps.env.UPLOAD_DIR, relPath)
  if (!existsSync(fullPath)) {
    throw new AppError('NOT_FOUND', 404, '背景图文件缺失，请重新上传')
  }

  const contentType = isOriginal ? (MIME_BY_FORMAT[row.mime] ?? 'application/octet-stream') : 'image/webp'
  return { fullPath, contentType }
}
