import { normalizeTitle } from '@songlist/shared'
import { and, eq, isNull, max } from 'drizzle-orm'
import { Elysia } from 'elysia'
import { songs, streamers, type AccountRow } from '../../db/schema'
import type { AppDeps } from '../../deps'
import { parseExcelBuffer } from '../../importers/excel'
import { AppError } from '../../lib/errors'
import { tryStreamerLock } from '../../lib/lock'
import { bumpDataRev } from '../../lib/rev'
import { nowIso, today } from '../../lib/time'
import { requireStreamerAccess } from '../../plugins/auth'
import { extractClientIp } from '../../plugins/rate-limit'
import { insertAudit } from '../audit/service'

/**
 * 阶段 1 临时直写版 Excel 导入（阶段 3 完整导入向导上线后下线）。
 * 复用 ExcelJS 解析，不写 import_staging，直接按 append / replace 单事务写入 songs。
 */
export async function importExcelSimple(
  deps: AppDeps,
  params: {
    streamerId: string
    file: Blob
    mode: 'append' | 'replace'
    confirm: string
    actor: AccountRow
    ip: string
  },
): Promise<{ stats: { added: number; deleted: number }; warnings: string[]; dataRev: number }> {
  const { streamerId, file, mode, confirm, actor, ip } = params
  deps.rateLimiter.importCreate(streamerId)

  if (mode === 'replace' && confirm.trim().toLowerCase() !== streamerId) {
    throw new AppError('VALIDATION_ERROR', 422, `全量覆盖必须输入主播 id「${streamerId}」确认`, {
      field: 'confirm',
    })
  }

  const maxBytes = deps.env.MAX_EXCEL_MB * 1024 * 1024
  if (file.size > maxBytes) {
    throw new AppError('PAYLOAD_TOO_LARGE', 413, `Excel 文件不能超过 ${deps.env.MAX_EXCEL_MB}MB`)
  }

  const buffer = await file.arrayBuffer()
  const parsed = await parseExcelBuffer(buffer, {
    maxBytes,
    maxRows: deps.env.MAX_EXCEL_ROWS,
  })

  if (parsed.rows.length === 0) {
    throw new AppError('VALIDATION_ERROR', 422, 'Excel 中没有有效歌曲行，已拒绝导入')
  }

  return tryStreamerLock(streamerId, 'IMPORT_LOCKED', '该主播正在执行导入或发布操作', () => {
    const now = nowIso()
    const stats = { added: 0, deleted: 0 }

    const dataRev = deps.db.transaction((tx) => {
      let nextPos = 10

      if (mode === 'replace') {
        const deletedRows = tx
          .update(songs)
          .set({ deletedAt: now, updatedAt: now })
          .where(and(eq(songs.streamerId, streamerId), isNull(songs.deletedAt)))
          .returning({ id: songs.id })
          .all()
        stats.deleted = deletedRows.length
      } else {
        const maxPosRow = tx
          .select({ max: max(songs.position) })
          .from(songs)
          .where(and(eq(songs.streamerId, streamerId), isNull(songs.deletedAt)))
          .get()
        nextPos = (maxPosRow?.max ?? 0) + 10
      }

      for (const row of parsed.rows) {
        const prov: Record<string, string> = { title: 'import:excel' }
        if (row.singer) prov.singer = 'import:excel'
        if (row.lang) prov.lang = 'import:excel'
        if (row.genre) prov.genre = 'import:excel'
        if (row.paid) prov.paid = 'import:excel'
        if (row.remark) prov.remark = 'import:excel'
        if (row.video) prov.video = 'import:excel'

        tx.insert(songs)
          .values({
            streamerId,
            position: nextPos,
            title: row.title,
            normalizedTitle: normalizeTitle(row.title),
            singer: row.singer,
            lang: row.lang,
            genre: row.genre,
            sc: row.sc,
            paid: row.paid,
            remark: row.remark,
            video: row.video,
            source: 'excel',
            fieldProvenance: JSON.stringify(prov),
            createdAt: now,
            updatedAt: now,
          })
          .run()

        nextPos += 10
        stats.added++
      }

      bumpDataRev(tx, streamerId, { songsUpdatedAt: today() })

      if (mode === 'replace') {
        insertAudit(tx, {
          actorId: actor.id,
          actorRole: actor.role as 'user' | 'admin',
          action: 'import_replaced',
          targetType: 'streamer',
          targetId: streamerId,
          detail: { sourceType: 'excel-simple', ...stats },
          ip,
        })
      }

      return tx
        .select({ dataRev: streamers.dataRev })
        .from(streamers)
        .where(eq(streamers.id, streamerId))
        .get()!.dataRev
    })

    return {
      stats,
      warnings: parsed.warnings,
      dataRev,
    }
  })
}

export function createSimpleImportRoutes(deps: AppDeps) {
  return new Elysia({ prefix: '/streamers/:id/imports' }).post('/excel-simple', async ({ params, request }) => {
    const ctx = requireStreamerAccess(deps, request, params.id, { rateLimitWrite: false })

    const contentType = request.headers.get('content-type') ?? ''
    if (!contentType.toLowerCase().includes('multipart/form-data')) {
      throw new AppError('UNSUPPORTED_MEDIA_TYPE', 415, '请使用 multipart/form-data 上传 Excel')
    }

    const form = await request.formData()
    const file = form.get('file')
    if (!(file instanceof Blob)) {
      throw new AppError('VALIDATION_ERROR', 400, '缺少上传文件字段 file', { field: 'file' })
    }

    const rawMode = String(form.get('mode') ?? 'append').trim()
    if (rawMode !== 'append' && rawMode !== 'replace') {
      throw new AppError('VALIDATION_ERROR', 400, 'mode 仅支持 append 或 replace', { field: 'mode' })
    }
    const confirm = String(form.get('confirm') ?? '')
    const ip = extractClientIp(request, deps.env.TRUST_PROXY)

    return importExcelSimple(deps, {
      streamerId: ctx.streamer.id,
      file,
      mode: rawMode,
      confirm,
      actor: ctx.account,
      ip,
    })
  })
}
