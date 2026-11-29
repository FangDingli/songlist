import { and, desc, eq, inArray, notInArray, sql } from 'drizzle-orm'
import type { AppDb } from '../../db/client'
import {
  importBatches,
  importStaging,
  songBackups,
  songs,
  streamers,
  type AccountRow,
  type SongRow,
} from '../../db/schema'
import type { AppDeps } from '../../deps'
import { AppError } from '../../lib/errors'
import { sha256, stableStringify } from '../../lib/hash'
import { withStreamerLock } from '../../lib/lock'
import { nowIso, today } from '../../lib/time'
import { insertAudit } from '../audit/service'

export interface BackupSongRecord {
  id: number
  streamer_id: string
  position: number
  title: string
  normalized_title: string
  singer: string
  lang: string
  genre: string
  sc: string | null
  paid: string | null
  remark: string | null
  video: string | null
  source: string
  field_provenance: string
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export interface BackupSummaryDto {
  id: number
  createdAt: string
  songCount: number
}

/** 将 songs 表行转为固定字段名的快照记录（独立于 Drizzle 字段映射） */
export function toBackupRecord(row: SongRow): BackupSongRecord {
  return {
    id: row.id,
    streamer_id: row.streamerId,
    position: row.position,
    title: row.title,
    normalized_title: row.normalizedTitle,
    singer: row.singer,
    lang: row.lang,
    genre: row.genre,
    sc: row.sc,
    paid: row.paid,
    remark: row.remark,
    video: row.video,
    source: row.source,
    field_provenance: row.fieldProvenance,
    deleted_at: row.deletedAt,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  }
}

function fromBackupRecord(rec: BackupSongRecord, streamerId: string): typeof songs.$inferInsert {
  return {
    id: rec.id,
    streamerId,
    position: rec.position,
    title: rec.title,
    normalizedTitle: rec.normalized_title,
    singer: rec.singer,
    lang: rec.lang,
    genre: rec.genre,
    sc: rec.sc,
    paid: rec.paid,
    remark: rec.remark,
    video: rec.video,
    source: rec.source,
    fieldProvenance: rec.field_provenance,
    deletedAt: rec.deleted_at,
    createdAt: rec.created_at,
    updatedAt: rec.updated_at,
  }
}

/**
 * 发布前自动保存歌曲表行快照：
 * - 按 id 排序后做规范化序列化与 SHA-256 去重；
 * - 内容与已有快照一致时跳过，避免连续发布或纯恢复后再发布挤掉历史；
 * - 每主播最多保留最近 2 条。
 */
export function createSongBackupIfChanged(
  db: AppDb,
  streamerId: string,
  allSongs: SongRow[],
): boolean {
  const ordered = [...allSongs].sort((a, b) => a.id - b.id).map(toBackupRecord)
  const payload = stableStringify(ordered)
  const hash = sha256(payload)

  const latest = db
    .select({ hash: songBackups.hash })
    .from(songBackups)
    .where(eq(songBackups.streamerId, streamerId))
    .orderBy(desc(songBackups.createdAt), desc(songBackups.id))
    .get()

  if (latest?.hash === hash) return false

  const activeCount = allSongs.filter((s) => !s.deletedAt).length

  let inserted = false
  db.transaction((tx) => {
    const insertedRows = tx
      .insert(songBackups)
      .values({
        streamerId,
        createdAt: nowIso(),
        songsJson: payload,
        hash,
        songCount: activeCount,
        formatVersion: 1,
      })
      .onConflictDoNothing()
      .returning({ id: songBackups.id })
      .all()

    inserted = insertedRows.length > 0

    const keep = tx
      .select({ id: songBackups.id })
      .from(songBackups)
      .where(eq(songBackups.streamerId, streamerId))
      .orderBy(desc(songBackups.createdAt), desc(songBackups.id))
      .limit(2)
      .all()

    if (keep.length > 0) {
      tx.delete(songBackups)
        .where(
          and(
            eq(songBackups.streamerId, streamerId),
            notInArray(
              songBackups.id,
              keep.map((k) => k.id),
            ),
          ),
        )
        .run()
    }
  })

  return inserted
}

export function listBackups(db: AppDb, streamerId: string): { items: BackupSummaryDto[] } {
  const rows = db
    .select({
      id: songBackups.id,
      createdAt: songBackups.createdAt,
      songCount: songBackups.songCount,
    })
    .from(songBackups)
    .where(eq(songBackups.streamerId, streamerId))
    .orderBy(desc(songBackups.createdAt), desc(songBackups.id))
    .limit(2)
    .all()

  return { items: rows }
}

/**
 * 恢复指定歌曲快照：只写数据库，不自动发布，不影响站点配置/别名/背景图。
 */
export async function restoreBackup(
  deps: AppDeps,
  params: {
    streamerId: string
    backupId: number
    confirm: string
    actor: AccountRow
    ip: string
  },
): Promise<{ dataRev: number; songCount: number; publishedRev: number }> {
  const { streamerId, backupId, confirm, actor, ip } = params
  if (confirm.trim().toLowerCase() !== streamerId) {
    throw new AppError('VALIDATION_ERROR', 422, `确认口令必须等于主播 id「${streamerId}」`, {
      field: 'confirm',
    })
  }

  return withStreamerLock(streamerId, () => {
    const backup = deps.db
      .select()
      .from(songBackups)
      .where(and(eq(songBackups.id, backupId), eq(songBackups.streamerId, streamerId)))
      .get()

    if (!backup) {
      throw new AppError('NOT_FOUND', 404, '备份不存在')
    }
    if (backup.formatVersion !== 1) {
      throw new AppError('CONFLICT', 409, '备份格式版本不兼容')
    }

    let records: BackupSongRecord[]
    try {
      const parsed = JSON.parse(backup.songsJson)
      if (!Array.isArray(parsed)) throw new Error('not array')
      records = parsed as BackupSongRecord[]
    } catch {
      throw new AppError('CONFLICT', 409, '备份内容已损坏')
    }

    const activeCount = records.filter((r) => !r.deleted_at).length

    const result = deps.db.transaction((tx) => {
      // 取消未应用的导入预览批次，避免删除 songs 触发 ON DELETE SET NULL 留下半残 staging
      const openBatches = tx
        .select({ id: importBatches.id })
        .from(importBatches)
        .where(
          and(
            eq(importBatches.streamerId, streamerId),
            inArray(importBatches.status, ['parsed', 'previewed']),
          ),
        )
        .all()

      if (openBatches.length > 0) {
        const ids = openBatches.map((b) => b.id)
        tx.delete(importStaging).where(inArray(importStaging.batchId, ids)).run()
        tx.update(importBatches).set({ status: 'cancelled' }).where(inArray(importBatches.id, ids)).run()
      }

      tx.delete(songs).where(eq(songs.streamerId, streamerId)).run()
      for (const rec of records) {
        tx.insert(songs).values(fromBackupRecord(rec, streamerId)).run()
      }

      tx.update(streamers)
        .set({
          dataRev: sql`${streamers.dataRev} + 1`,
          songsUpdatedAt: today(),
          updatedAt: nowIso(),
        })
        .where(eq(streamers.id, streamerId))
        .run()

      insertAudit(tx, {
        actorId: actor.id,
        actorRole: actor.role as 'user' | 'admin',
        action: 'restored',
        targetType: 'streamer',
        targetId: streamerId,
        detail: { backupId, songCount: activeCount },
        ip,
      })

      const updated = tx
        .select({ dataRev: streamers.dataRev, publishedRev: streamers.publishedRev })
        .from(streamers)
        .where(eq(streamers.id, streamerId))
        .get()!

      return {
        dataRev: updated.dataRev,
        songCount: activeCount,
        publishedRev: updated.publishedRev,
      }
    })

    return result
  })
}
