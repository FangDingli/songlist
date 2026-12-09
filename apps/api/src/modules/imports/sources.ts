import { and, asc, eq } from 'drizzle-orm'
import type { AppDb } from '../../db/client'
import { importSources, type ImportSourceRow } from '../../db/schema'
import type { ImportSourceConfig, RemoteSourceType } from '../../importers/types'
import { AppError } from '../../lib/errors'
import { nowIso } from '../../lib/time'
import {
  starlwrConfigSchema,
  sukiConfigSchema,
  twosomeConfigSchema,
  type SourceCreateInput,
  type SourcePatchInput
} from './schemas'

export interface ImportSourceDto {
  id: number
  streamerId: string
  type: RemoteSourceType
  label: string
  config: ImportSourceConfig
  lastSyncAt: string | null
  lastStatus: 'ok' | 'error' | null
  lastError: string | null
  enabled: boolean
  createdAt: string
  updatedAt: string
}

export function toImportSourceDto(row: ImportSourceRow): ImportSourceDto {
  let config: ImportSourceConfig
  try {
    config = JSON.parse(row.config) as ImportSourceConfig
  } catch {
    config =
      row.type === 'starlwr'
        ? { host: '', uid: '' }
        : row.type === 'suki'
          ? { slug: '' }
          : { slug: '', nextActionId: '' }
  }
  return {
    id: row.id,
    streamerId: row.streamerId,
    type: row.type as RemoteSourceType,
    label: row.label,
    config,
    lastSyncAt: row.lastSyncAt,
    lastStatus: (row.lastStatus as 'ok' | 'error' | null) ?? null,
    lastError: row.lastError,
    enabled: row.enabled === 1,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  }
}

export function listImportSources(db: AppDb, streamerId: string): { items: ImportSourceDto[] } {
  const rows = db
    .select()
    .from(importSources)
    .where(eq(importSources.streamerId, streamerId))
    .orderBy(asc(importSources.id))
    .all()
  return { items: rows.map(toImportSourceDto) }
}

export function createImportSource(db: AppDb, streamerId: string, input: SourceCreateInput): ImportSourceDto {
  const existing = db
    .select({ id: importSources.id })
    .from(importSources)
    .where(and(eq(importSources.streamerId, streamerId), eq(importSources.type, input.type)))
    .get()

  if (existing) {
    throw new AppError('CONFLICT', 409, `该主播已配置过 ${input.type} 来源，请直接编辑现有配置`)
  }

  const now = nowIso()
  const row = db
    .insert(importSources)
    .values({
      streamerId,
      type: input.type,
      label: input.label,
      config: JSON.stringify(input.config),
      enabled: input.enabled ? 1 : 0,
      createdAt: now,
      updatedAt: now
    })
    .returning()
    .get()

  return toImportSourceDto(row)
}

export function updateImportSource(
  db: AppDb,
  streamerId: string,
  sourceId: number,
  input: SourcePatchInput
): ImportSourceDto {
  const existing = db
    .select()
    .from(importSources)
    .where(and(eq(importSources.id, sourceId), eq(importSources.streamerId, streamerId)))
    .get()

  if (!existing) {
    throw new AppError('NOT_FOUND', 404, '导入来源配置不存在')
  }

  let nextConfigStr = existing.config
  if (input.config !== undefined) {
    const parsed =
      existing.type === 'starlwr'
        ? starlwrConfigSchema.safeParse(input.config)
        : existing.type === 'suki'
          ? sukiConfigSchema.safeParse(input.config)
          : twosomeConfigSchema.safeParse(input.config)

    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]
      throw new AppError('VALIDATION_ERROR', 422, firstIssue?.message ?? '来源配置参数不合法', {
        fields: parsed.error.issues.map(i => ({
          field: i.path.join('.') || 'config',
          message: i.message
        }))
      })
    }
    nextConfigStr = JSON.stringify(parsed.data)
  }

  const row = db
    .update(importSources)
    .set({
      label: input.label ?? existing.label,
      config: nextConfigStr,
      enabled: input.enabled !== undefined ? (input.enabled ? 1 : 0) : existing.enabled,
      updatedAt: nowIso()
    })
    .where(eq(importSources.id, sourceId))
    .returning()
    .get()

  return toImportSourceDto(row)
}

export function deleteImportSource(db: AppDb, streamerId: string, sourceId: number): void {
  const deleted = db
    .delete(importSources)
    .where(and(eq(importSources.id, sourceId), eq(importSources.streamerId, streamerId)))
    .returning({ id: importSources.id })
    .get()

  if (!deleted) {
    throw new AppError('NOT_FOUND', 404, '导入来源配置不存在')
  }
}

/** 按 (streamerId, type) 写入或更新已记住的外部歌单来源（用于直接粘贴网址一键导入） */
export function upsertImportSourceByType(
  db: AppDb,
  streamerId: string,
  params: {
    type: RemoteSourceType
    label: string
    config: ImportSourceConfig
  }
): ImportSourceDto {
  const existing = db
    .select()
    .from(importSources)
    .where(and(eq(importSources.streamerId, streamerId), eq(importSources.type, params.type)))
    .get()

  const now = nowIso()
  if (existing) {
    const updated = db
      .update(importSources)
      .set({
        label: params.label,
        config: JSON.stringify(params.config),
        enabled: 1,
        updatedAt: now
      })
      .where(eq(importSources.id, existing.id))
      .returning()
      .get()
    return toImportSourceDto(updated)
  }

  const inserted = db
    .insert(importSources)
    .values({
      streamerId,
      type: params.type,
      label: params.label,
      config: JSON.stringify(params.config),
      enabled: 1,
      createdAt: now,
      updatedAt: now
    })
    .returning()
    .get()
  return toImportSourceDto(inserted)
}
