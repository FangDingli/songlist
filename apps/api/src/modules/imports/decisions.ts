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

export type PreviewConflictKind = 'none' | 'one_to_one' | 'multi' | 'batch_duplicate'

export interface PreviewGroup {
  normalizedTitle: string
  conflictKind: PreviewConflictKind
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
  oneToOneGroups: number
  pendingGroups: number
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
 * - 1 对 1 同名（库内 1 首且本次 1 首）：默认推荐 skip + matchedSongId（即「保留已有，放弃本次新增」，不静默覆盖旧歌）
 * - 1 对多 / 多对一 / 多对多（库内已有且双方合计 ≥ 3 首）：整组 pending，须人工勾选保留项
 * - 仅本次导入内重复（库内无同名但本次 ≥ 2 首）：首行预设新增，其余行 pending，须人工确认
 * - 单行且无同名：按 mode 直接新增（add_anyway / force_new）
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
    if (matches.length === 1 && rows.length === 1) {
      result.set(rows[0]!.rowNo, { decision: 'skip', matchedSongId: matches[0]!.id })
    } else if (matches.length >= 1) {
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
  let oneToOneGroups = 0
  let pendingGroups = 0
  let pendingRows = 0

  const allGroups: PreviewGroup[] = []

  for (const g of orderedGroups) {
    const matches = currentByTitle.get(g.normTitle) ?? []
    const isBatchDuplicate = g.rows.length > 1
    const hasDbMatch = matches.length > 0
    const hasConflict = isBatchDuplicate || hasDbMatch
    const conflictKind: PreviewConflictKind = !hasConflict
      ? 'none'
      : matches.length === 1 && g.rows.length === 1
        ? 'one_to_one'
        : hasDbMatch
          ? 'multi'
          : 'batch_duplicate'

    if (hasConflict) {
      conflictGroups++
      duplicateRows += g.rows.length
      if (conflictKind === 'one_to_one') oneToOneGroups++
    } else {
      newCount += g.rows.length
    }

    let groupHasPending = false
    const previewRows: PreviewGroupRow[] = g.rows.map(r => {
      const def = defaults.get(r.rowNo) ?? { decision: 'pending' as const }
      if (def.decision === 'pending') {
        pendingRows++
        groupHasPending = true
      }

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
    if (groupHasPending) pendingGroups++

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
      conflictKind,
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
    return (
      g.rows.some(r => r.raw.title.toLowerCase().includes(kw) || r.raw.singer.toLowerCase().includes(kw)) ||
      g.matches.some(m => m.title.toLowerCase().includes(kw) || m.singer.toLowerCase().includes(kw))
    )
  })

  // 冲突页优先把待确认的多首重名/批内重复排在前面，减少翻页查找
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
      oneToOneGroups,
      pendingGroups,
      pendingRows,
      warnings: warningCount
    },
    groups: paged,
    total: filtered.length
  }
}
