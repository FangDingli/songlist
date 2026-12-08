import { normalizeTitle } from '@songlist/shared'
import {
  SONG_MERGE_FIELDS,
  type ImportDecisionType,
  type ImportMode,
  type ImportSourceType,
  type RawImportSong,
  type SongMergeField
} from '../../importers/types'

export interface ActiveSongSnapshot {
  id: number
  title: string
  normalizedTitle: string
  singer: string
  lang: string
  genre: string
  sc: string | null
  paid: string | null
  remark: string | null
  video: string | null
  position: number
  source: string
  fieldProvenance: string
}

export interface StagedSongRow {
  rowNo: number
  normalizedTitle: string
  raw: RawImportSong
}

export interface ComputedDecision {
  decision: ImportDecisionType
  matchedSongId?: number
}

export interface ProtectedFieldDiff {
  field: SongMergeField
  currentValue: string
  incomingValue: string
  provenance: string
}

export interface PreviewGroupRow {
  rowNo: number
  raw: RawImportSong
  decision: ImportDecisionType
  matchedSongId?: number
  matchedSongIds: number[]
  protectedDiffs: Record<number, ProtectedFieldDiff[]>
}

export interface PreviewMatchSong {
  songId: number
  title: string
  singer: string
  lang: string
  genre: string
  sc: string | null
  paid: string | null
  remark: string | null
  video: string | null
  position: number
  source: string
  fieldProvenance: Record<string, string>
}

export interface PreviewGroup {
  normalizedTitle: string
  hasConflict: boolean
  isBatchDuplicate: boolean
  hasDbMatch: boolean
  rows: PreviewGroupRow[]
  matches: PreviewMatchSong[]
}

export interface ImportPreviewSummary {
  total: number
  new: number
  duplicateRows: number
  conflictGroups: number
  pendingRows: number
  warnings: number
}

export function parseProvenance(raw: string | null | undefined): Record<string, string> {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, string>
    }
  } catch {
    /* 损坏的历史 provenance 回退空对象 */
  }
  return {}
}

export function provenanceForNew(raw: RawImportSong, sourceType: ImportSourceType): Record<string, string> {
  const tag = `import:${sourceType}`
  const prov: Record<string, string> = { title: tag }
  if (raw.singer) prov.singer = tag
  if (raw.lang) prov.lang = tag
  if (raw.genre) prov.genre = tag
  if (raw.sc) prov.sc = tag
  if (raw.paid) prov.paid = tag
  if (raw.remark) prov.remark = tag
  if (raw.video) prov.video = tag
  return prov
}

/**
 * 唯一推荐决策纯函数（预览与 apply 共用，杜绝两份漂移逻辑）：
 * - 命中 1 首库内同名：首行推荐 reuse，其余行 pending
 * - 命中多首库内同名（1:N）：全部 pending（禁止自动合并到第一条）
 * - 无库内同名且批内重复：首行按 mode 推荐 add_anyway/force_new，其余行 pending
 * - 单行且无同名：按 mode 推荐 add_anyway/force_new
 */
export function computeImportDecisions(
  staged: StagedSongRow[],
  current: ActiveSongSnapshot[],
  mode: ImportMode
): Map<number, ComputedDecision> {
  const currentByTitle = new Map<string, ActiveSongSnapshot[]>()
  for (const s of current) {
    const list = currentByTitle.get(s.normalizedTitle) ?? []
    list.push(s)
    currentByTitle.set(s.normalizedTitle, list)
  }

  const stagedByTitle = new Map<string, StagedSongRow[]>()
  for (const r of [...staged].sort((a, b) => a.rowNo - b.rowNo)) {
    const list = stagedByTitle.get(r.normalizedTitle) ?? []
    list.push(r)
    stagedByTitle.set(r.normalizedTitle, list)
  }

  const newDecision: ImportDecisionType = mode === 'append' ? 'add_anyway' : 'force_new'
  const result = new Map<number, ComputedDecision>()

  for (const [normTitle, rows] of stagedByTitle.entries()) {
    const matches = currentByTitle.get(normTitle) ?? []
    if (matches.length === 1) {
      result.set(rows[0]!.rowNo, { decision: 'reuse', matchedSongId: matches[0]!.id })
      for (let i = 1; i < rows.length; i++) {
        result.set(rows[i]!.rowNo, { decision: 'pending' })
      }
    } else if (matches.length > 1) {
      for (const r of rows) {
        result.set(r.rowNo, { decision: 'pending' })
      }
    } else if (rows.length > 1) {
      result.set(rows[0]!.rowNo, { decision: newDecision })
      for (let i = 1; i < rows.length; i++) {
        result.set(rows[i]!.rowNo, { decision: 'pending' })
      }
    } else {
      result.set(rows[0]!.rowNo, { decision: newDecision })
    }
  }

  return result
}

/** 计算导入行与某条库内歌曲之间受保护字段（manual 或跨来源）的差异，供预览页勾选 overrides */
export function inspectProtectedFieldDiffs(
  current: ActiveSongSnapshot,
  incoming: RawImportSong,
  sourceType: ImportSourceType
): ProtectedFieldDiff[] {
  const provenance = parseProvenance(current.fieldProvenance)
  const incomingTag = `import:${sourceType}`
  const diffs: ProtectedFieldDiff[] = []

  for (const field of SONG_MERGE_FIELDS) {
    const next = incoming[field]
    if (next === undefined || next === null || next === '') continue
    const prevVal = current[field] ?? ''
    if (String(prevVal) === String(next)) continue

    const prevProv = provenance[field]
    const isProtected = prevProv === 'manual' || Boolean(prevProv && prevProv !== incomingTag)
    if (isProtected && prevProv) {
      diffs.push({
        field,
        currentValue: String(prevVal),
        incomingValue: String(next),
        provenance: prevProv
      })
    }
  }

  return diffs
}

export interface MergedSongValues {
  title?: string
  singer?: string
  lang?: string
  genre?: string
  sc?: string | null
  paid?: string | null
  remark?: string | null
  video?: string | null
}

/**
 * 按字段 provenance 规则合并旧歌曲与导入行：
 * - 导入空值不清空旧值
 * - manual 与跨来源字段默认受保护，仅 overrides 显式放行时覆盖
 * - 同来源或原字段无 provenance 可直接刷新
 */
export function mergeSongFields(
  current: ActiveSongSnapshot,
  incoming: RawImportSong,
  sourceType: ImportSourceType,
  overrides: SongMergeField[] = []
): {
  values: MergedSongValues
  provenance: Record<string, string>
  normalizedTitle: string
} {
  const values: MergedSongValues = {}
  const provenance = parseProvenance(current.fieldProvenance)
  const incomingTag = `import:${sourceType}`
  const overrideSet = new Set<SongMergeField>(overrides)

  for (const field of SONG_MERGE_FIELDS) {
    const next = incoming[field]
    if (next === undefined || next === null || next === '') continue
    const prevProv = provenance[field]
    const protectedField = prevProv === 'manual' || Boolean(prevProv && prevProv !== incomingTag)
    if (protectedField && !overrideSet.has(field)) continue

    if (field === 'title' || field === 'singer' || field === 'lang' || field === 'genre') {
      values[field] = String(next)
    } else {
      values[field] = next
    }
    provenance[field] = incomingTag
  }

  const finalTitle = values.title || current.title
  return {
    values,
    provenance,
    normalizedTitle: normalizeTitle(finalTitle)
  }
}

export function buildPreviewGroups(
  staged: StagedSongRow[],
  current: ActiveSongSnapshot[],
  mode: ImportMode,
  sourceType: ImportSourceType,
  warningCount: number,
  query: { filter: 'conflicts' | 'all'; q?: string; page: number; pageSize: number }
): {
  summary: ImportPreviewSummary
  groups: PreviewGroup[]
  total: number
} {
  const defaults = computeImportDecisions(staged, current, mode)
  const currentByTitle = new Map<string, ActiveSongSnapshot[]>()
  for (const s of current) {
    const list = currentByTitle.get(s.normalizedTitle) ?? []
    list.push(s)
    currentByTitle.set(s.normalizedTitle, list)
  }

  const orderedGroups: Array<{ normTitle: string; rows: StagedSongRow[] }> = []
  const groupIdx = new Map<string, number>()

  for (const row of [...staged].sort((a, b) => a.rowNo - b.rowNo)) {
    const existingIdx = groupIdx.get(row.normalizedTitle)
    if (existingIdx !== undefined) {
      orderedGroups[existingIdx]!.rows.push(row)
    } else {
      groupIdx.set(row.normalizedTitle, orderedGroups.length)
      orderedGroups.push({ normTitle: row.normalizedTitle, rows: [row] })
    }
  }

  let newCount = 0
  let duplicateRows = 0
  let conflictGroups = 0
  let pendingRows = 0

  const allGroups: PreviewGroup[] = []

  for (const g of orderedGroups) {
    const matches = currentByTitle.get(g.normTitle) ?? []
    const isBatchDuplicate = g.rows.length > 1
    const hasDbMatch = matches.length > 0
    const hasConflict = isBatchDuplicate || hasDbMatch

    if (hasConflict) {
      conflictGroups++
      duplicateRows += g.rows.length
    } else {
      newCount += g.rows.length
    }

    const previewRows: PreviewGroupRow[] = g.rows.map(r => {
      const def = defaults.get(r.rowNo) ?? { decision: 'pending' as const }
      if (def.decision === 'pending') pendingRows++

      const protectedDiffs: Record<number, ProtectedFieldDiff[]> = {}
      for (const m of matches) {
        const diffs = inspectProtectedFieldDiffs(m, r.raw, sourceType)
        if (diffs.length > 0) {
          protectedDiffs[m.id] = diffs
        }
      }

      return {
        rowNo: r.rowNo,
        raw: r.raw,
        decision: def.decision,
        ...(def.matchedSongId !== undefined ? { matchedSongId: def.matchedSongId } : {}),
        matchedSongIds: matches.map(m => m.id),
        protectedDiffs
      }
    })

    const previewMatches: PreviewMatchSong[] = matches.map(m => ({
      songId: m.id,
      title: m.title,
      singer: m.singer,
      lang: m.lang,
      genre: m.genre,
      sc: m.sc,
      paid: m.paid,
      remark: m.remark,
      video: m.video,
      position: m.position,
      source: m.source,
      fieldProvenance: parseProvenance(m.fieldProvenance)
    }))

    allGroups.push({
      normalizedTitle: g.normTitle,
      hasConflict,
      isBatchDuplicate,
      hasDbMatch,
      rows: previewRows,
      matches: previewMatches
    })
  }

  const kw = query.q?.trim().toLowerCase() ?? ''
  const filtered = allGroups.filter(g => {
    if (query.filter === 'conflicts' && !g.hasConflict) return false
    if (!kw) return true
    if (g.normalizedTitle.includes(kw)) return true
    return g.rows.some(r => r.raw.title.toLowerCase().includes(kw) || r.raw.singer.toLowerCase().includes(kw))
  })

  // 冲突页优先把存在 pending 行（1:N 或批内重复）的分组排在前面，减少用户翻页查找
  if (query.filter === 'conflicts') {
    filtered.sort((a, b) => {
      const aPending = a.rows.some(r => r.decision === 'pending') ? 0 : 1
      const bPending = b.rows.some(r => r.decision === 'pending') ? 0 : 1
      return aPending - bPending
    })
  }

  const offset = (query.page - 1) * query.pageSize
  const paged = filtered.slice(offset, offset + query.pageSize)

  return {
    summary: {
      total: staged.length,
      new: newCount,
      duplicateRows,
      conflictGroups,
      pendingRows,
      warnings: warningCount
    },
    groups: paged,
    total: filtered.length
  }
}
