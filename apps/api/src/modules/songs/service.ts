import {
  isBlankOrUnknown,
  isPaidSong,
  normalizeTitle,
  songLangs,
  songTags,
  type PaginatedResult,
  type SongSource
} from '@songlist/shared'
import { and, asc, eq, isNull, like, max, ne, or } from 'drizzle-orm'
import ExcelJS from 'exceljs'
import type { AppDb } from '../../db/client'
import { songs, streamers, type SongRow } from '../../db/schema'
import type { AppDeps } from '../../deps'
import { AppError } from '../../lib/errors'
import { withStreamerLock } from '../../lib/lock'
import { bumpDataRev } from '../../lib/rev'
import { nowIso, today } from '../../lib/time'
import type { ReorderInput, SongCreateInput, SongListQuery, SongPatchInput } from './schemas'

export interface SongDto {
  id: number
  position: number
  title: string
  singer: string
  lang: string
  genre: string
  sc: string | null
  paid: string | null
  remark: string | null
  video: string | null
  source: SongSource
  fieldProvenance: Record<string, string>
  deletedAt: string | null
  updatedAt: string
}

export interface DuplicateTitleWarning {
  code: 'DUPLICATE_TITLE'
  songIds: number[]
}

export interface SongLookupSuggestion {
  title: string
  singer: string
  lang: string
  genre: string
  occurrences: number
}

export interface SongLookupResult {
  existsInOwn: boolean
  items: SongLookupSuggestion[]
}

function parseProvenance(raw: string): Record<string, string> {
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {}
  } catch {
    return {}
  }
}

export function toSongDto(row: SongRow): SongDto {
  return {
    id: row.id,
    position: row.position,
    title: row.title,
    singer: row.singer,
    lang: row.lang,
    genre: row.genre,
    sc: row.sc,
    paid: row.paid,
    remark: row.remark,
    video: row.video,
    source: row.source as SongSource,
    fieldProvenance: parseProvenance(row.fieldProvenance),
    deletedAt: row.deletedAt,
    updatedAt: row.updatedAt
  }
}

function findSameTitleIds(db: AppDb, streamerId: string, normalizedTitle: string, excludeSongId: number): number[] {
  return db
    .select({ id: songs.id })
    .from(songs)
    .where(
      and(
        eq(songs.streamerId, streamerId),
        eq(songs.normalizedTitle, normalizedTitle),
        isNull(songs.deletedAt),
        ne(songs.id, excludeSongId)
      )
    )
    .all()
    .map(r => r.id)
}

function buildManualProvenance(input: SongCreateInput): Record<string, string> {
  const prov: Record<string, string> = { title: 'manual' }
  const keys = ['singer', 'lang', 'genre', 'sc', 'paid', 'remark', 'video'] as const
  for (const key of keys) {
    const val = input[key]
    if (val !== undefined && val !== null && val !== '') {
      prov[key] = 'manual'
    }
  }
  return prov
}

export function listSongs(db: AppDb, streamerId: string, query: SongListQuery): PaginatedResult<SongDto> {
  const conditions = [eq(songs.streamerId, streamerId)]
  if (!query.includeDeleted) {
    conditions.push(isNull(songs.deletedAt))
  }
  if (query.keyword && query.keyword.length > 0) {
    const pattern = `%${query.keyword}%`
    conditions.push(or(like(songs.title, pattern), like(songs.singer, pattern))!)
  }

  let rows = db
    .select()
    .from(songs)
    .where(and(...conditions))
    .orderBy(asc(songs.position), asc(songs.id))
    .all()

  // 标签筛选在应用层按分隔符拆分过滤，避免 LIKE '%tag%' 误匹配
  if (query.tagKind === 'paid') {
    rows = rows.filter(r => isPaidSong(r))
  } else if (query.tagKind === 'free') {
    rows = rows.filter(r => !isPaidSong(r))
  } else if (query.tagKind === 'language' && query.tag) {
    rows = rows.filter(r => songLangs(r).includes(query.tag!))
  } else if (query.tagKind === 'genre' && query.tag) {
    rows = rows.filter(r => songTags(r).includes(query.tag!))
  } else if (query.tag) {
    rows = rows.filter(r => songTags(r).includes(query.tag!) || songLangs(r).includes(query.tag!))
  }

  const total = rows.length
  if (query.all) {
    return {
      items: rows.map(toSongDto),
      total,
      page: 1,
      pageSize: total || query.pageSize
    }
  }
  const offset = (query.page - 1) * query.pageSize
  const items = rows.slice(offset, offset + query.pageSize).map(toSongDto)

  return {
    items,
    total,
    page: query.page,
    pageSize: query.pageSize
  }
}

/**
 * 按规范化歌名在全库有效歌曲中查询可复用的基础曲目信息（仅返回公共字段：歌名/歌手/语种/曲风），
 * 绝不透出其他主播的付费标准、歌切、私人备注或归属信息；同时标记当前主播歌单内是否已有同名歌曲。
 */
export function lookupSongsByTitle(db: AppDb, streamerId: string, rawTitle: string): SongLookupResult {
  const normalized = normalizeTitle(rawTitle)
  if (!normalized) {
    return { existsInOwn: false, items: [] }
  }

  const matchedRows = db
    .select({
      streamerId: songs.streamerId,
      title: songs.title,
      singer: songs.singer,
      lang: songs.lang,
      genre: songs.genre
    })
    .from(songs)
    .where(and(eq(songs.normalizedTitle, normalized), isNull(songs.deletedAt)))
    .all()

  let existsInOwn = false
  const grouped = new Map<
    string,
    { title: string; singer: string; lang: string; genre: string; occurrences: number; completeness: number }
  >()

  for (const row of matchedRows) {
    if (row.streamerId === streamerId) {
      existsInOwn = true
    }

    const singer = isBlankOrUnknown(row.singer) ? '' : row.singer.trim()
    const lang = isBlankOrUnknown(row.lang) ? '' : row.lang.trim()
    const genre = isBlankOrUnknown(row.genre) ? '' : row.genre.trim()
    const completeness = (singer ? 1 : 0) + (lang ? 1 : 0) + (genre ? 1 : 0)
    if (completeness === 0) continue

    const key = `${singer.toLowerCase()}\u0000${lang.toLowerCase()}\u0000${genre.toLowerCase()}`
    const prev = grouped.get(key)
    if (prev) {
      prev.occurrences++
    } else {
      grouped.set(key, {
        title: row.title,
        singer,
        lang,
        genre,
        occurrences: 1,
        completeness
      })
    }
  }

  const items: SongLookupSuggestion[] = [...grouped.values()]
    .sort((a, b) => {
      // 优先信息更完整且出现频次更高的组合
      if (b.completeness !== a.completeness) return b.completeness - a.completeness
      return b.occurrences - a.occurrences
    })
    .slice(0, 5)
    .map(({ title, singer, lang, genre, occurrences }) => ({
      title,
      singer,
      lang,
      genre,
      occurrences
    }))

  return { existsInOwn, items }
}

/** 导出当前主播全部有效歌曲为模板兼容 .xlsx（仅包含「歌曲列表」工作表，便于修改后直接重新导入） */
export async function exportStreamerSongsExcel(
  db: AppDb,
  streamerId: string
): Promise<{ buffer: Uint8Array; filename: string }> {
  const streamer = db.select({ id: streamers.id }).from(streamers).where(eq(streamers.id, streamerId)).get()

  if (!streamer) {
    throw new AppError('NOT_FOUND', 404, '主播不存在')
  }

  const activeRows = db
    .select()
    .from(songs)
    .where(and(eq(songs.streamerId, streamerId), isNull(songs.deletedAt)))
    .orderBy(asc(songs.position), asc(songs.id))
    .all()

  const wb = new ExcelJS.Workbook()
  const songSheet = wb.addWorksheet('歌曲列表')
  songSheet.addRow(['歌名', '歌手', '语种', '类型', '付费', '歌切', '备注'])
  songSheet.getRow(1).font = { bold: true }

  for (const r of activeRows) {
    const paidText = r.paid?.trim() || (r.sc && r.sc.trim() !== '0' ? `${r.sc.trim()}SC` : '')
    songSheet.addRow([
      r.title,
      r.singer || '',
      r.lang || '',
      r.genre || '',
      paidText,
      r.video?.trim() || '',
      r.remark?.trim() || ''
    ])
  }

  songSheet.columns = [
    { width: 28 },
    { width: 20 },
    { width: 12 },
    { width: 22 },
    { width: 14 },
    { width: 18 },
    { width: 32 }
  ]

  const ab = await wb.xlsx.writeBuffer()
  return {
    buffer: new Uint8Array(ab as ArrayBuffer),
    filename: `${streamerId}-songlist-${today()}.xlsx`
  }
}

export async function createSong(
  deps: AppDeps,
  streamerId: string,
  input: SongCreateInput
): Promise<{ song: SongDto; warnings: DuplicateTitleWarning[] }> {
  return withStreamerLock(streamerId, () => {
    const title = input.title.trim()
    const normalized = normalizeTitle(title)
    const now = nowIso()

    const insertMode = input.insertPosition ?? 'end'

    const created = deps.db.transaction(tx => {
      if (insertMode === 'end') {
        const maxPosRow = tx
          .select({ max: max(songs.position) })
          .from(songs)
          .where(and(eq(songs.streamerId, streamerId), isNull(songs.deletedAt)))
          .get()
        const nextPos = (maxPosRow?.max ?? 0) + 10

        const row = tx
          .insert(songs)
          .values({
            streamerId,
            position: nextPos,
            title,
            normalizedTitle: normalized,
            singer: input.singer ?? '',
            lang: input.lang ?? '',
            genre: input.genre ?? '',
            sc: input.sc ?? null,
            paid: input.paid ?? null,
            remark: input.remark ?? null,
            video: input.video ?? null,
            source: 'manual',
            fieldProvenance: JSON.stringify(buildManualProvenance(input)),
            createdAt: now,
            updatedAt: now
          })
          .returning()
          .get()

        bumpDataRev(tx, streamerId, { songsUpdatedAt: today() })
        return row
      }

      // 插入到开头或指定行后：读取当前有效歌曲顺序，拼接后按步长 10 规范化 position
      const activeRows = tx
        .select({ id: songs.id, position: songs.position })
        .from(songs)
        .where(and(eq(songs.streamerId, streamerId), isNull(songs.deletedAt)))
        .orderBy(asc(songs.position), asc(songs.id))
        .all()

      const insertIdx =
        insertMode === 'start' ? 0 : Math.min(activeRows.length, Math.max(0, input.insertAfterRow ?? activeRows.length))

      const initialPos =
        insertIdx >= activeRows.length ? (activeRows[activeRows.length - 1]?.position ?? 0) + 10 : (insertIdx + 1) * 10

      const inserted = tx
        .insert(songs)
        .values({
          streamerId,
          position: initialPos,
          title,
          normalizedTitle: normalized,
          singer: input.singer ?? '',
          lang: input.lang ?? '',
          genre: input.genre ?? '',
          sc: input.sc ?? null,
          paid: input.paid ?? null,
          remark: input.remark ?? null,
          video: input.video ?? null,
          source: 'manual',
          fieldProvenance: JSON.stringify(buildManualProvenance(input)),
          createdAt: now,
          updatedAt: now
        })
        .returning()
        .get()

      if (insertIdx < activeRows.length) {
        const ordered = [
          ...activeRows.slice(0, insertIdx).map(r => ({ id: r.id, position: r.position })),
          { id: inserted.id, position: initialPos },
          ...activeRows.slice(insertIdx).map(r => ({ id: r.id, position: r.position }))
        ]

        for (let i = 0; i < ordered.length; i++) {
          const item = ordered[i]!
          const targetPos = (i + 1) * 10
          if (item.position !== targetPos) {
            tx.update(songs)
              .set({ position: targetPos })
              .where(and(eq(songs.id, item.id), eq(songs.streamerId, streamerId)))
              .run()
          }
        }
        inserted.position = (insertIdx + 1) * 10
      }

      bumpDataRev(tx, streamerId, { songsUpdatedAt: today() })
      return inserted
    })

    const duplicates = findSameTitleIds(deps.db, streamerId, normalized, created.id)
    return {
      song: toSongDto(created),
      warnings: duplicates.length > 0 ? [{ code: 'DUPLICATE_TITLE', songIds: duplicates }] : []
    }
  })
}

export async function updateSong(
  deps: AppDeps,
  streamerId: string,
  songId: number,
  input: SongPatchInput
): Promise<{ song: SongDto; warnings: DuplicateTitleWarning[] }> {
  return withStreamerLock(streamerId, () => {
    const existing = deps.db
      .select()
      .from(songs)
      .where(and(eq(songs.id, songId), eq(songs.streamerId, streamerId)))
      .get()
    if (!existing) {
      throw new AppError('NOT_FOUND', 404, '歌曲不存在')
    }

    const provenance = parseProvenance(existing.fieldProvenance)
    const updates: Partial<typeof songs.$inferInsert> = { updatedAt: nowIso() }

    if (input.title !== undefined) {
      const trimmed = input.title.trim()
      if (!trimmed) {
        throw new AppError('VALIDATION_ERROR', 400, '歌名不能为空', { field: 'title' })
      }
      updates.title = trimmed
      updates.normalizedTitle = normalizeTitle(trimmed)
      provenance.title = 'manual'
    }
    if (input.singer !== undefined) {
      updates.singer = input.singer
      provenance.singer = 'manual'
    }
    if (input.lang !== undefined) {
      updates.lang = input.lang
      provenance.lang = 'manual'
    }
    if (input.genre !== undefined) {
      updates.genre = input.genre
      provenance.genre = 'manual'
    }
    if (input.sc !== undefined) {
      updates.sc = input.sc
      provenance.sc = 'manual'
    }
    if (input.paid !== undefined) {
      updates.paid = input.paid
      provenance.paid = 'manual'
    }
    if (input.remark !== undefined) {
      updates.remark = input.remark
      provenance.remark = 'manual'
    }
    if (input.video !== undefined) {
      updates.video = input.video
      provenance.video = 'manual'
    }

    updates.fieldProvenance = JSON.stringify(provenance)

    const updated = deps.db.transaction(tx => {
      const row = tx
        .update(songs)
        .set(updates)
        .where(and(eq(songs.id, songId), eq(songs.streamerId, streamerId)))
        .returning()
        .get()

      bumpDataRev(tx, streamerId, { songsUpdatedAt: today() })
      return row!
    })

    const duplicates = findSameTitleIds(deps.db, streamerId, updated.normalizedTitle, updated.id)
    return {
      song: toSongDto(updated),
      warnings: duplicates.length > 0 ? [{ code: 'DUPLICATE_TITLE', songIds: duplicates }] : []
    }
  })
}

export async function softDeleteSong(deps: AppDeps, streamerId: string, songId: number): Promise<void> {
  return withStreamerLock(streamerId, () => {
    const existing = deps.db
      .select({ id: songs.id })
      .from(songs)
      .where(and(eq(songs.id, songId), eq(songs.streamerId, streamerId)))
      .get()
    if (!existing) {
      throw new AppError('NOT_FOUND', 404, '歌曲不存在')
    }

    const now = nowIso()
    deps.db.transaction(tx => {
      tx.update(songs)
        .set({ deletedAt: now, updatedAt: now })
        .where(and(eq(songs.id, songId), eq(songs.streamerId, streamerId)))
        .run()
      bumpDataRev(tx, streamerId, { songsUpdatedAt: today() })
    })
  })
}

export async function restoreSong(deps: AppDeps, streamerId: string, songId: number): Promise<SongDto> {
  return withStreamerLock(streamerId, () => {
    const existing = deps.db
      .select({ id: songs.id })
      .from(songs)
      .where(and(eq(songs.id, songId), eq(songs.streamerId, streamerId)))
      .get()
    if (!existing) {
      throw new AppError('NOT_FOUND', 404, '歌曲不存在')
    }

    const updated = deps.db.transaction(tx => {
      const row = tx
        .update(songs)
        .set({ deletedAt: null, updatedAt: nowIso() })
        .where(and(eq(songs.id, songId), eq(songs.streamerId, streamerId)))
        .returning()
        .get()
      bumpDataRev(tx, streamerId, { songsUpdatedAt: today() })
      return row!
    })

    return toSongDto(updated)
  })
}

export async function reorderSongs(
  deps: AppDeps,
  streamerId: string,
  input: ReorderInput
): Promise<{ updated: number; dataRev: number }> {
  return withStreamerLock(streamerId, () => {
    const active = deps.db
      .select({ id: songs.id })
      .from(songs)
      .where(and(eq(songs.streamerId, streamerId), isNull(songs.deletedAt)))
      .all()

    const activeSet = new Set(active.map(a => a.id))
    const uniqueInput = new Set(input.orderedIds)

    if (
      input.orderedIds.length !== active.length ||
      uniqueInput.size !== input.orderedIds.length ||
      input.orderedIds.some(id => !activeSet.has(id))
    ) {
      throw new AppError('VALIDATION_ERROR', 422, '排序列表必须不多不少覆盖全部未删除歌曲')
    }

    const now = nowIso()
    const dataRev = deps.db.transaction(tx => {
      input.orderedIds.forEach((id, idx) => {
        tx.update(songs)
          .set({ position: (idx + 1) * 10, updatedAt: now })
          .where(and(eq(songs.id, id), eq(songs.streamerId, streamerId)))
          .run()
      })
      bumpDataRev(tx, streamerId, { songsUpdatedAt: today() })
      return tx.select({ dataRev: streamers.dataRev }).from(streamers).where(eq(streamers.id, streamerId)).get()!
        .dataRev
    })

    return { updated: input.orderedIds.length, dataRev }
  })
}
