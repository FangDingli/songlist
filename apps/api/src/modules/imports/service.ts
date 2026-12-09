import { deriveSeed, HEX_COLOR_RE, normalizeHexColor, normalizeTitle, parseExternalSonglistUrl } from '@songlist/shared'
import { and, asc, desc, eq, inArray, isNull, lt, sql } from 'drizzle-orm'
import type { AppDb } from '../../db/client'
import {
  importBatches,
  importSources,
  importStaging,
  songs,
  streamers,
  type AccountRow,
  type ImportBatchRow
} from '../../db/schema'
import type { AppDeps } from '../../deps'
import { parseExcelBuffer } from '../../importers/excel'
import { fetchStarlwrImport } from '../../importers/starlwr'
import { fetchSukiImport } from '../../importers/suki'
import { fetchTwosomeImport } from '../../importers/twosome'
import {
  DEFAULT_2SOME_NEXT_ACTION_ID,
  type FetchLike,
  type ImportConfigPatch,
  type ImportMode,
  type ImportSourceConfig,
  type ImportSourceType,
  type ParsedImport,
  type RawImportSong,
  type RemoteSourceType,
  type StarlwrSourceConfig,
  type SukiSourceConfig,
  type TwosomeSourceConfig
} from '../../importers/types'
import { AppError } from '../../lib/errors'
import { tryStreamerLock } from '../../lib/lock'
import { bumpDataRev } from '../../lib/rev'
import { addHours, nowIso, today } from '../../lib/time'
import { insertAudit } from '../audit/service'
import {
  buildPreviewGroups,
  computeImportDecisions,
  mergeSongFields,
  provenanceForNew,
  type ActiveSongSnapshot,
  type ImportPreviewSummary,
  type PreviewGroup,
  type StagedSongRow
} from './decisions'
import type { ImportApplyInput } from './schemas'
import { upsertImportSourceByType } from './sources'

const STAGING_TTL_HOURS = 24
const EXPIRED_BATCH_RETENTION_DAYS = 7

export interface ImportBatchStats {
  added: number
  updated: number
  skipped: number
  deleted: number
}

export interface ImportBatchItemDto {
  id: number
  streamerId: string
  sourceType: ImportSourceType
  sourceId: number | null
  mode: ImportMode
  status: 'parsed' | 'previewed' | 'applied' | 'cancelled' | 'expired'
  stats: ImportBatchStats | null
  createdAt: string
  appliedAt: string | null
  expiresAt: string | null
}

export interface CreateBatchResponse {
  batchId: number
  status: 'previewed'
  summary: ImportPreviewSummary
}

export interface ImportPreviewResponse {
  batch: {
    id: number
    streamerId: string
    sourceType: ImportSourceType
    sourceId: number | null
    mode: ImportMode
    status: string
    createdAt: string
    expiresAt: string | null
  }
  summary: ImportPreviewSummary
  groups: PreviewGroup[]
  total: number
  page: number
  pageSize: number
  configPatch: ImportConfigPatch | null
  warnings: string[]
}

function getActiveSongs(db: AppDb, streamerId: string): ActiveSongSnapshot[] {
  return db
    .select({
      id: songs.id,
      title: songs.title,
      normalizedTitle: songs.normalizedTitle,
      singer: songs.singer,
      lang: songs.lang,
      genre: songs.genre,
      sc: songs.sc,
      paid: songs.paid,
      remark: songs.remark,
      video: songs.video,
      position: songs.position,
      source: songs.source,
      fieldProvenance: songs.fieldProvenance
    })
    .from(songs)
    .where(and(eq(songs.streamerId, streamerId), isNull(songs.deletedAt)))
    .orderBy(asc(songs.position), asc(songs.id))
    .all()
}

function parseJsonOrNull<T>(raw: string | null | undefined): T | null {
  if (!raw) return null
  try {
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

function isBatchExpired(batch: ImportBatchRow): boolean {
  if (batch.status === 'expired') return true
  if (!batch.expiresAt) return false
  return new Date(batch.expiresAt).getTime() <= Date.now()
}

function stageParsedImport(
  deps: AppDeps,
  params: {
    streamerId: string
    sourceType: ImportSourceType
    sourceId: number | null
    mode: ImportMode
    actorId: number
    parsed: ParsedImport
  }
): CreateBatchResponse {
  const { streamerId, sourceType, sourceId, mode, actorId, parsed } = params
  if (parsed.rows.length === 0) {
    throw new AppError('VALIDATION_ERROR', 422, '导入数据中没有有效歌曲行，已拒绝创建预览')
  }

  const now = nowIso()
  const expiresAt = addHours(STAGING_TTL_HOURS)
  const current = getActiveSongs(deps.db, streamerId)

  const stagedInput: StagedSongRow[] = parsed.rows.map((raw, idx) => ({
    rowNo: idx + 1,
    normalizedTitle: normalizeTitle(raw.title),
    raw
  }))

  const defaults = computeImportDecisions(stagedInput, current, mode)
  const matchesByTitle = new Map<string, number[]>()
  for (const s of current) {
    const ids = matchesByTitle.get(s.normalizedTitle) ?? []
    ids.push(s.id)
    matchesByTitle.set(s.normalizedTitle, ids)
  }

  const previewMeta = buildPreviewGroups(stagedInput, current, mode, sourceType, parsed.warnings.length, {
    filter: 'conflicts',
    page: 1,
    pageSize: 1
  })

  const batchId = deps.db.transaction(tx => {
    const batch = tx
      .insert(importBatches)
      .values({
        streamerId,
        sourceType,
        sourceId,
        mode,
        operatorId: actorId,
        status: 'previewed',
        configPatch: parsed.configPatch ? JSON.stringify(parsed.configPatch) : null,
        warnings: parsed.warnings.length > 0 ? JSON.stringify(parsed.warnings) : null,
        createdAt: now,
        expiresAt
      })
      .returning({ id: importBatches.id })
      .get()

    for (const row of stagedInput) {
      const def = defaults.get(row.rowNo) ?? { decision: 'pending' as const }
      const matchedIds = matchesByTitle.get(row.normalizedTitle) ?? []
      tx.insert(importStaging)
        .values({
          batchId: batch.id,
          rowNo: row.rowNo,
          raw: JSON.stringify(row.raw),
          normalizedTitle: row.normalizedTitle,
          decision: def.decision,
          matchedSongId: def.matchedSongId ?? null,
          matchedSongIds: matchedIds.length > 0 ? JSON.stringify(matchedIds) : null
        })
        .run()
    }

    return batch.id
  })

  return {
    batchId,
    status: 'previewed',
    summary: previewMeta.summary
  }
}

export async function createExcelImportBatch(
  deps: AppDeps,
  params: {
    streamerId: string
    file: Blob
    filename?: string
    mode: ImportMode
    actor: AccountRow
  }
): Promise<CreateBatchResponse> {
  deps.rateLimiter.importCreate(params.streamerId)

  const maxBytes = deps.env.MAX_EXCEL_MB * 1024 * 1024
  if (params.file.size > maxBytes) {
    throw new AppError('PAYLOAD_TOO_LARGE', 413, `Excel 文件不能超过 ${deps.env.MAX_EXCEL_MB}MB`)
  }

  const buffer = await params.file.arrayBuffer()
  const parsed = await parseExcelBuffer(buffer, {
    maxBytes,
    maxRows: deps.env.MAX_EXCEL_ROWS,
    filename: params.filename
  })

  return tryStreamerLock(params.streamerId, 'IMPORT_LOCKED', '该主播正在执行导入或发布操作', () =>
    stageParsedImport(deps, {
      streamerId: params.streamerId,
      sourceType: 'excel',
      sourceId: null,
      mode: params.mode,
      actorId: params.actor.id,
      parsed
    })
  )
}

export async function createSourceImportBatch(
  deps: AppDeps,
  params: {
    streamerId: string
    sourceType: RemoteSourceType
    sourceId: number
    mode: ImportMode
    actor: AccountRow
    fetcher?: FetchLike
    twosomeDelayMs?: number
  }
): Promise<CreateBatchResponse> {
  deps.rateLimiter.importCreate(params.streamerId)

  const source = deps.db
    .select()
    .from(importSources)
    .where(and(eq(importSources.id, params.sourceId), eq(importSources.streamerId, params.streamerId)))
    .get()

  if (!source) {
    throw new AppError('NOT_FOUND', 404, '导入来源配置不存在')
  }
  if (source.type !== params.sourceType) {
    throw new AppError('VALIDATION_ERROR', 422, `来源类型不匹配：该来源为 ${source.type}`)
  }
  if (source.enabled !== 1) {
    throw new AppError('VALIDATION_ERROR', 422, '该导入来源已停用，请先启用后再同步')
  }

  let parsed: ParsedImport
  const now = nowIso()
  try {
    const rawConfig = JSON.parse(source.config) as StarlwrSourceConfig | TwosomeSourceConfig | SukiSourceConfig
    if (params.sourceType === 'starlwr') {
      parsed = await fetchStarlwrImport(rawConfig as StarlwrSourceConfig, { fetcher: params.fetcher })
    } else if (params.sourceType === 'suki') {
      parsed = await fetchSukiImport(rawConfig as SukiSourceConfig, { fetcher: params.fetcher })
    } else {
      parsed = await fetchTwosomeImport(rawConfig as TwosomeSourceConfig, {
        fetcher: params.fetcher,
        delayMs: params.twosomeDelayMs
      })
    }

    deps.db
      .update(importSources)
      .set({ lastSyncAt: now, lastStatus: 'ok', lastError: null, updatedAt: now })
      .where(eq(importSources.id, source.id))
      .run()
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err)
    deps.db
      .update(importSources)
      .set({ lastStatus: 'error', lastError: errMsg.slice(0, 500), updatedAt: now })
      .where(eq(importSources.id, source.id))
      .run()
    throw err
  }

  return tryStreamerLock(params.streamerId, 'IMPORT_LOCKED', '该主播正在执行导入或发布操作', () =>
    stageParsedImport(deps, {
      streamerId: params.streamerId,
      sourceType: params.sourceType,
      sourceId: source.id,
      mode: params.mode,
      actorId: params.actor.id,
      parsed
    })
  )
}

/**
 * 根据用户直接粘贴的完整外部歌单网址自动识别平台、保存/更新常用来源并立刻拉取生成导入预览。
 */
export async function createUrlImportBatch(
  deps: AppDeps,
  params: {
    streamerId: string
    url: string
    mode: ImportMode
    nextActionId?: string
    actor: AccountRow
    fetcher?: FetchLike
    twosomeDelayMs?: number
  }
): Promise<CreateBatchResponse & { sourceId: number; sourceType: RemoteSourceType }> {
  const parsedUrl = parseExternalSonglistUrl(params.url)
  if (!parsedUrl.ok) {
    throw new AppError('VALIDATION_ERROR', 422, parsedUrl.reason, { field: 'url' })
  }

  let config: ImportSourceConfig
  if (parsedUrl.type === '2some') {
    // 若用户未手动填写 nextActionId，优先沿用该主播之前保存的 2some nextActionId，否则使用默认值
    let resolvedActionId = params.nextActionId?.trim() || ''
    if (!resolvedActionId) {
      const prev = deps.db
        .select({ config: importSources.config })
        .from(importSources)
        .where(and(eq(importSources.streamerId, params.streamerId), eq(importSources.type, '2some')))
        .get()
      if (prev) {
        try {
          const prevCfg = JSON.parse(prev.config) as Partial<TwosomeSourceConfig>
          if (prevCfg.nextActionId?.trim()) resolvedActionId = prevCfg.nextActionId.trim()
        } catch {
          /* 回退默认值 */
        }
      }
    }
    config = {
      slug: parsedUrl.config.slug,
      nextActionId: resolvedActionId || DEFAULT_2SOME_NEXT_ACTION_ID
    }
  } else if (parsedUrl.type === 'starlwr') {
    config = { host: parsedUrl.config.host, uid: parsedUrl.config.uid }
  } else {
    config = { slug: parsedUrl.config.slug }
  }

  const saved = upsertImportSourceByType(deps.db, params.streamerId, {
    type: parsedUrl.type,
    label: parsedUrl.label,
    config
  })

  const batch = await createSourceImportBatch(deps, {
    streamerId: params.streamerId,
    sourceType: parsedUrl.type,
    sourceId: saved.id,
    mode: params.mode,
    actor: params.actor,
    fetcher: params.fetcher,
    twosomeDelayMs: params.twosomeDelayMs
  })

  return {
    ...batch,
    sourceId: saved.id,
    sourceType: parsedUrl.type
  }
}

export function listImportBatches(
  db: AppDb,
  streamerId: string,
  query: { page: number; pageSize: number }
): { items: ImportBatchItemDto[]; total: number; page: number; pageSize: number } {
  const totalRow = db
    .select({ count: sql<number>`count(*)` })
    .from(importBatches)
    .where(eq(importBatches.streamerId, streamerId))
    .get()
  const total = Number(totalRow?.count ?? 0)
  const offset = (query.page - 1) * query.pageSize

  const rows = db
    .select()
    .from(importBatches)
    .where(eq(importBatches.streamerId, streamerId))
    .orderBy(desc(importBatches.createdAt), desc(importBatches.id))
    .limit(query.pageSize)
    .offset(offset)
    .all()

  return {
    items: rows.map(r => {
      const expired = (r.status === 'parsed' || r.status === 'previewed') && isBatchExpired(r)
      return {
        id: r.id,
        streamerId: r.streamerId,
        sourceType: r.sourceType as ImportSourceType,
        sourceId: r.sourceId,
        mode: r.mode as ImportMode,
        status: expired ? 'expired' : (r.status as ImportBatchItemDto['status']),
        stats: parseJsonOrNull<ImportBatchStats>(r.stats),
        createdAt: r.createdAt,
        appliedAt: r.appliedAt,
        expiresAt: r.expiresAt
      }
    }),
    total,
    page: query.page,
    pageSize: query.pageSize
  }
}

export function getBatchOrThrow(db: AppDb, batchId: number): ImportBatchRow {
  const batch = db.select().from(importBatches).where(eq(importBatches.id, batchId)).get()
  if (!batch) {
    throw new AppError('NOT_FOUND', 404, '导入批次不存在')
  }
  return batch
}

export function getImportBatchPreview(
  db: AppDb,
  batchId: number,
  query: { page: number; pageSize: number; q?: string; filter: 'conflicts' | 'all' }
): ImportPreviewResponse {
  const batch = getBatchOrThrow(db, batchId)
  if (batch.status === 'cancelled') {
    throw new AppError('CONFLICT', 409, '该导入批次已取消')
  }
  if (batch.status === 'applied') {
    throw new AppError('CONFLICT', 409, '该导入批次已应用，预览数据已清理')
  }
  if (isBatchExpired(batch)) {
    throw new AppError('IMPORT_EXPIRED', 410, '该导入预览已过期，请重新导入')
  }

  const stagingRows = db
    .select()
    .from(importStaging)
    .where(eq(importStaging.batchId, batchId))
    .orderBy(asc(importStaging.rowNo))
    .all()

  const staged: StagedSongRow[] = stagingRows.map(r => ({
    rowNo: r.rowNo,
    normalizedTitle: r.normalizedTitle,
    raw: JSON.parse(r.raw) as RawImportSong
  }))

  const warnings = parseJsonOrNull<string[]>(batch.warnings) ?? []
  const configPatch = parseJsonOrNull<ImportConfigPatch>(batch.configPatch)
  const current = getActiveSongs(db, batch.streamerId)

  const built = buildPreviewGroups(
    staged,
    current,
    batch.mode as ImportMode,
    batch.sourceType as ImportSourceType,
    warnings.length,
    query
  )

  return {
    batch: {
      id: batch.id,
      streamerId: batch.streamerId,
      sourceType: batch.sourceType as ImportSourceType,
      sourceId: batch.sourceId,
      mode: batch.mode as ImportMode,
      status: batch.status,
      createdAt: batch.createdAt,
      expiresAt: batch.expiresAt
    },
    summary: built.summary,
    groups: built.groups,
    total: built.total,
    page: query.page,
    pageSize: query.pageSize,
    configPatch,
    warnings
  }
}

function applyConfigPatchTx(
  tx: Parameters<Parameters<AppDb['transaction']>[0]>[0],
  streamerId: string,
  patch: ImportConfigPatch,
  actorRole: 'user' | 'admin'
): boolean {
  const existing = tx.select().from(streamers).where(eq(streamers.id, streamerId)).get()
  if (!existing) throw new AppError('NOT_FOUND', 404, '主播不存在')

  const updates: Partial<typeof streamers.$inferInsert> = {}
  if (patch.title !== undefined) {
    const t = patch.title.trim()
    if (!t || t.length > 100) {
      throw new AppError('VALIDATION_ERROR', 422, '同步配置中的歌单标题不合法（需 1–100 字符）', { field: 'title' })
    }
    updates.title = t
  }
  if (patch.subtitle !== undefined) {
    updates.subtitle = patch.subtitle?.trim() || null
  }
  if (patch.avatar !== undefined) {
    const av = patch.avatar?.trim() || null
    if (av && !/^https?:\/\/|^\/\//.test(av)) {
      throw new AppError('VALIDATION_ERROR', 422, '同步配置中的头像地址不合法', { field: 'avatar' })
    }
    updates.avatar = av
  }
  if (patch.avatarManual !== undefined) {
    updates.avatarManual = patch.avatarManual ? 1 : 0
  }
  if (patch.theme !== undefined) {
    const raw = patch.theme?.trim() || null
    if (raw) {
      if (!HEX_COLOR_RE.test(raw)) {
        throw new AppError('VALIDATION_ERROR', 422, '同步配置中的主题色格式不合法', { field: 'theme' })
      }
      updates.theme = patch.themeForced ? normalizeHexColor(raw) : deriveSeed(raw)
    } else {
      updates.theme = null
    }
  }
  if (patch.themeForced !== undefined) {
    updates.themeForced = patch.themeForced ? 1 : 0
  }
  if (patch.mobileCols !== undefined) {
    if (patch.mobileCols !== 1 && patch.mobileCols !== 2) {
      throw new AppError('VALIDATION_ERROR', 422, '手机端列数仅支持 1 或 2', { field: 'mobileCols' })
    }
    updates.mobileCols = patch.mobileCols
  }
  if (patch.orderTemplate !== undefined) {
    updates.orderTemplate = patch.orderTemplate?.trim() || null
  }
  // 直播间 ID 遵循账号权限约定：仅管理员允许通过同步配置修改，普通主播静默忽略
  if (patch.liveroomId !== undefined && actorRole === 'admin') {
    const lid = patch.liveroomId?.trim() || null
    if (lid && !/^\d{1,20}$/.test(lid)) {
      throw new AppError('VALIDATION_ERROR', 422, '直播间 ID 必须为 1–20 位纯数字', { field: 'liveroomId' })
    }
    updates.liveroomId = lid
  }

  if (Object.keys(updates).length === 0) return false
  updates.updatedAt = nowIso()
  tx.update(streamers).set(updates).where(eq(streamers.id, streamerId)).run()
  return true
}

export async function applyImportBatch(
  deps: AppDeps,
  params: {
    batchId: number
    input: ImportApplyInput
    actor: AccountRow
    ip: string
  }
): Promise<{ batchId: number; stats: ImportBatchStats; dataRev: number }> {
  const meta = getBatchOrThrow(deps.db, params.batchId)

  return tryStreamerLock(meta.streamerId, 'IMPORT_LOCKED', '该主播正在执行导入或发布操作', () => {
    const batch = getBatchOrThrow(deps.db, params.batchId)
    if (batch.status === 'applied') {
      throw new AppError('CONFLICT', 409, '该导入批次已应用')
    }
    if (batch.status === 'cancelled') {
      throw new AppError('CONFLICT', 409, '该导入批次已取消')
    }
    if (isBatchExpired(batch)) {
      throw new AppError('IMPORT_EXPIRED', 410, '该导入预览已过期，请重新导入')
    }

    const stagingRows = deps.db
      .select()
      .from(importStaging)
      .where(eq(importStaging.batchId, batch.id))
      .orderBy(asc(importStaging.rowNo))
      .all()

    const staged: StagedSongRow[] = stagingRows.map(r => ({
      rowNo: r.rowNo,
      normalizedTitle: r.normalizedTitle,
      raw: JSON.parse(r.raw) as RawImportSong
    }))

    const current = getActiveSongs(deps.db, batch.streamerId)
    const mode = batch.mode as ImportMode
    const sourceType = batch.sourceType as ImportSourceType
    const defaultDecisions = computeImportDecisions(staged, current, mode)
    const userDecisionMap = new Map(params.input.decisions.map(d => [d.rowNo, d]))

    const currentById = new Map(current.map(s => [s.id, s]))
    const currentByTitle = new Map<string, ActiveSongSnapshot[]>()
    for (const s of current) {
      const list = currentByTitle.get(s.normalizedTitle) ?? []
      list.push(s)
      currentByTitle.set(s.normalizedTitle, list)
    }

    const stagedByTitle = new Map<string, StagedSongRow[]>()
    for (const r of staged) {
      const list = stagedByTitle.get(r.normalizedTitle) ?? []
      list.push(r)
      stagedByTitle.set(r.normalizedTitle, list)
    }

    const keepIdSet = new Set<number>()
    const removeIdSet = new Set<number>()

    for (const id of params.input.keepSongIds ?? []) {
      if (!currentById.has(id)) {
        throw new AppError('VALIDATION_ERROR', 422, '指定的保留歌曲不存在或已被删除', { songId: id })
      }
      keepIdSet.add(id)
    }
    for (const id of params.input.removeSongIds ?? []) {
      if (!currentById.has(id)) {
        throw new AppError('VALIDATION_ERROR', 422, '指定的移除歌曲不存在或已被删除', { songId: id })
      }
      if (keepIdSet.has(id)) {
        throw new AppError('VALIDATION_ERROR', 422, '同一首歌曲不能同时设为保留和移除', { songId: id })
      }
      removeIdSet.add(id)
    }

    const newDecision = mode === 'append' ? ('add_anyway' as const) : ('force_new' as const)
    const defaultOneToOneAction = params.input.defaultOneToOneAction ?? 'keep_existing'

    type EffectiveRowDecision = {
      decision: 'pending' | 'skip' | 'add_anyway' | 'reuse' | 'force_new'
      matchedSongId?: number
      overrides: NonNullable<ImportApplyInput['decisions'][number]['overrides']>
    }
    const effectiveMap = new Map<number, EffectiveRowDecision>()

    // 对未单独指定决策的 1 对 1 重名分组应用全局默认策略（跨分页生效）
    for (const [normTitle, rows] of stagedByTitle.entries()) {
      const matches = currentByTitle.get(normTitle) ?? []
      if (matches.length === 1 && rows.length === 1) {
        const row = rows[0]!
        const existing = matches[0]!
        if (!userDecisionMap.has(row.rowNo) && !keepIdSet.has(existing.id) && !removeIdSet.has(existing.id)) {
          if (defaultOneToOneAction === 'keep_existing') {
            effectiveMap.set(row.rowNo, { decision: 'skip', matchedSongId: existing.id, overrides: [] })
            keepIdSet.add(existing.id)
          } else if (defaultOneToOneAction === 'replace_existing') {
            effectiveMap.set(row.rowNo, { decision: newDecision, overrides: [] })
            removeIdSet.add(existing.id)
          } else {
            effectiveMap.set(row.rowNo, { decision: newDecision, overrides: [] })
            keepIdSet.add(existing.id)
          }
        }
      }
    }

    const pendingRowNos: number[] = []
    for (const row of staged) {
      let eff = effectiveMap.get(row.rowNo)
      if (!eff) {
        const userDec = userDecisionMap.get(row.rowNo)
        const fallbackDec = defaultDecisions.get(row.rowNo)
        const decision = userDec?.decision ?? fallbackDec?.decision ?? 'pending'
        const matchedSongId = userDec?.matchedSongId ?? fallbackDec?.matchedSongId
        const overrides = userDec?.overrides ?? []
        eff = { decision, matchedSongId, overrides }
        effectiveMap.set(row.rowNo, eff)

        if (decision === 'skip' && matchedSongId && currentById.has(matchedSongId) && !removeIdSet.has(matchedSongId)) {
          keepIdSet.add(matchedSongId)
        }
      }
      if (eff.decision === 'pending') {
        pendingRowNos.push(row.rowNo)
      }
    }

    if (pendingRowNos.length > 0) {
      throw new AppError(
        'IMPORT_PENDING_DECISIONS',
        422,
        `还有 ${pendingRowNos.length} 条重名歌曲尚未确认处理方式，请先在预览中选择`,
        {
          pendingRowNos
        }
      )
    }

    // 追加模式下，若某同名分组正好是 1 首移除 + 1 首新增（1 对 1 替换），让新歌继承原位置，不跳到末尾
    const inheritedPosByRowNo = new Map<number, number>()
    if (mode === 'append') {
      for (const [normTitle, rows] of stagedByTitle.entries()) {
        const matches = currentByTitle.get(normTitle) ?? []
        const removedMatches = matches.filter(m => removeIdSet.has(m.id))
        const addedRows = rows.filter(r => {
          const dec = effectiveMap.get(r.rowNo)?.decision
          return dec === 'add_anyway' || dec === 'force_new'
        })
        if (removedMatches.length === 1 && addedRows.length === 1) {
          inheritedPosByRowNo.set(addedRows[0]!.rowNo, removedMatches[0]!.position)
        }
      }
    }

    const reusedIds = new Set<number>()
    const positionedKeepIds = new Set<number>()
    const stats: ImportBatchStats = { added: 0, updated: 0, skipped: 0, deleted: 0 }
    const configPatch = parseJsonOrNull<ImportConfigPatch>(batch.configPatch)
    const now = nowIso()

    let posSeq = 10
    let appendPos = current.reduce((m, s) => Math.max(m, s.position), 0) + 10

    const dataRev = deps.db.transaction(tx => {
      for (const row of staged) {
        const eff = effectiveMap.get(row.rowNo)!
        const { decision, matchedSongId, overrides } = eff

        if (decision === 'skip') {
          stats.skipped++
          if (mode === 'replace') {
            const matches = currentByTitle.get(row.normalizedTitle) ?? []
            for (const m of matches) {
              if (keepIdSet.has(m.id) && !positionedKeepIds.has(m.id) && !reusedIds.has(m.id)) {
                tx.update(songs).set({ position: posSeq, updatedAt: now }).where(eq(songs.id, m.id)).run()
                positionedKeepIds.add(m.id)
                posSeq += 10
              }
            }
          }
          continue
        }

        if (decision === 'add_anyway' || decision === 'force_new') {
          let position: number
          if (mode === 'replace') {
            position = posSeq
            posSeq += 10
          } else if (inheritedPosByRowNo.has(row.rowNo)) {
            position = inheritedPosByRowNo.get(row.rowNo)!
          } else {
            position = appendPos
            appendPos += 10
          }
          tx.insert(songs)
            .values({
              streamerId: batch.streamerId,
              position,
              title: row.raw.title,
              normalizedTitle: normalizeTitle(row.raw.title),
              singer: row.raw.singer ?? '',
              lang: row.raw.lang ?? '',
              genre: row.raw.genre ?? '',
              sc: row.raw.sc ?? null,
              paid: row.raw.paid ?? null,
              remark: row.raw.remark ?? null,
              video: row.raw.video ?? null,
              source: sourceType,
              fieldProvenance: JSON.stringify(provenanceForNew(row.raw, sourceType)),
              createdAt: now,
              updatedAt: now
            })
            .run()
          stats.added++
          continue
        }

        // reuse（兼容老接口调用）
        if (!matchedSongId || !currentById.has(matchedSongId)) {
          throw new AppError('VALIDATION_ERROR', 422, `第 ${row.rowNo} 行沿用旧记录必须指定有效歌曲`, {
            rowNo: row.rowNo
          })
        }
        if (removeIdSet.has(matchedSongId)) {
          throw new AppError('VALIDATION_ERROR', 422, '同一首歌曲不能同时沿用和移除', {
            rowNo: row.rowNo,
            matchedSongId
          })
        }
        if (reusedIds.has(matchedSongId)) {
          throw new AppError(
            'VALIDATION_ERROR',
            422,
            `同一首旧歌不能被多行重复沿用（第 ${row.rowNo} 行），请改为新增或跳过`,
            {
              rowNo: row.rowNo,
              matchedSongId
            }
          )
        }
        reusedIds.add(matchedSongId)

        const target = currentById.get(matchedSongId)!
        const merged = mergeSongFields(target, row.raw, sourceType, overrides)
        tx.update(songs)
          .set({
            ...merged.values,
            position: mode === 'replace' ? posSeq : target.position,
            normalizedTitle: merged.normalizedTitle,
            source: sourceType,
            fieldProvenance: JSON.stringify(merged.provenance),
            deletedAt: null,
            updatedAt: now
          })
          .where(eq(songs.id, target.id))
          .run()
        stats.updated++
        posSeq += 10
      }

      if (mode === 'replace') {
        for (const song of current) {
          if (keepIdSet.has(song.id) && !positionedKeepIds.has(song.id) && !reusedIds.has(song.id)) {
            tx.update(songs).set({ position: posSeq, updatedAt: now }).where(eq(songs.id, song.id)).run()
            positionedKeepIds.add(song.id)
            posSeq += 10
          }
        }
        for (const song of current) {
          if (!reusedIds.has(song.id) && !keepIdSet.has(song.id)) {
            tx.update(songs).set({ deletedAt: now, updatedAt: now }).where(eq(songs.id, song.id)).run()
            stats.deleted++
          }
        }
      } else {
        for (const song of current) {
          if (removeIdSet.has(song.id) && !reusedIds.has(song.id)) {
            tx.update(songs).set({ deletedAt: now, updatedAt: now }).where(eq(songs.id, song.id)).run()
            stats.deleted++
          }
        }
      }

      const configChanged =
        Boolean(params.input.syncConfig && configPatch) &&
        applyConfigPatchTx(tx, batch.streamerId, configPatch!, params.actor.role as 'user' | 'admin')

      const songChanged = stats.added + stats.updated + stats.deleted > 0
      if (songChanged || configChanged) {
        bumpDataRev(tx, batch.streamerId, { songsUpdatedAt: songChanged ? today() : undefined })
      }

      tx.update(importBatches)
        .set({ status: 'applied', appliedAt: now, stats: JSON.stringify(stats) })
        .where(eq(importBatches.id, batch.id))
        .run()

      tx.delete(importStaging).where(eq(importStaging.batchId, batch.id)).run()

      if (mode === 'replace') {
        insertAudit(tx, {
          actorId: params.actor.id,
          actorRole: params.actor.role as 'user' | 'admin',
          action: 'import_replaced',
          targetType: 'streamer',
          targetId: batch.streamerId,
          detail: { batchId: batch.id, sourceType, ...stats },
          ip: params.ip
        })
      }

      return tx.select({ dataRev: streamers.dataRev }).from(streamers).where(eq(streamers.id, batch.streamerId)).get()!
        .dataRev
    })

    return {
      batchId: batch.id,
      stats,
      dataRev
    }
  })
}

export function cancelImportBatch(db: AppDb, batchId: number): void {
  const batch = getBatchOrThrow(db, batchId)
  if (batch.status === 'applied') {
    throw new AppError('CONFLICT', 409, '已应用的导入批次不可取消')
  }
  db.transaction(tx => {
    tx.delete(importStaging).where(eq(importStaging.batchId, batchId)).run()
    tx.update(importBatches).set({ status: 'cancelled' }).where(eq(importBatches.id, batchId)).run()
  })
}

/**
 * 定时清理任务（§7.10）：
 * 1. 已超过 expires_at 的 parsed/previewed 批次标记 expired 并删除其 staging 行；
 * 2. 超过 7 天的 cancelled/expired 批次记录直接清理。
 */
export function cleanupExpiredImports(
  db: AppDb,
  nowDate = new Date()
): { expiredBatches: number; purgedBatches: number } {
  const nowStr = nowDate.toISOString()
  const retentionCutoff = new Date(nowDate.getTime() - EXPIRED_BATCH_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString()

  return db.transaction(tx => {
    const expirable = tx
      .select({ id: importBatches.id })
      .from(importBatches)
      .where(and(inArray(importBatches.status, ['parsed', 'previewed']), lt(importBatches.expiresAt, nowStr)))
      .all()

    if (expirable.length > 0) {
      const ids = expirable.map(r => r.id)
      tx.delete(importStaging).where(inArray(importStaging.batchId, ids)).run()
      tx.update(importBatches).set({ status: 'expired' }).where(inArray(importBatches.id, ids)).run()
    }

    const purged = tx
      .delete(importBatches)
      .where(and(inArray(importBatches.status, ['cancelled', 'expired']), lt(importBatches.createdAt, retentionCutoff)))
      .returning({ id: importBatches.id })
      .all()

    return {
      expiredBatches: expirable.length,
      purgedBatches: purged.length
    }
  })
}
