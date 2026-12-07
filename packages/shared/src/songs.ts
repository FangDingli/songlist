/** genre 分隔符：中英文分号、中英文逗号、顿号、斜杠 */
const GENRE_SPLIT_RE = /[;；,，、/]/

/** lang 分隔符：比 genre 多支持半角/全角加号 */
const LANG_SPLIT_RE = /[;；,，、/+＋]/

function splitUnique(value: string | null | undefined, re: RegExp): string[] {
  if (!value) return []
  return [
    ...new Set(
      value
        .split(re)
        .map(s => s.trim())
        .filter(Boolean)
    )
  ]
}

/** 拆分歌曲类型标签（与观众侧 src/utils/songs.ts 语义一致） */
export function songTags(song: { genre?: string | null }): string[] {
  return splitUnique(song.genre, GENRE_SPLIT_RE)
}

/** 拆分歌曲语种标签（与观众侧 src/utils/songs.ts 语义一致） */
export function songLangs(song: { lang?: string | null }): string[] {
  return splitUnique(song.lang, LANG_SPLIT_RE)
}

/** 历史数据与默认缺省中常见的「未知」占位文本 */
export const UNKNOWN_PLACEHOLDER = '未知'

/** 判断字段值是否为空白或历史遗留的「未知」占位值 */
export function isBlankOrUnknown(value: string | null | undefined): boolean {
  if (!value) return true
  const trimmed = value.trim()
  return trimmed === '' || trimmed === UNKNOWN_PLACEHOLDER
}

/**
 * 解析观众端单个字段的展示文本：
 * 有实际内容时原样展示；空白或历史「未知」时由主播配置的 emptyFieldText 决定（留空则不展示）。
 */
export function resolveDisplayField(value: string | null | undefined, emptyFieldText?: string | null): string {
  if (!isBlankOrUnknown(value)) return value!.trim()
  return emptyFieldText?.trim() ?? ''
}

export type MissingSongField = '歌手' | '语种' | '曲风'

/** 检查歌曲必填之外的核心展示信息（歌手、语种、曲风）是否缺失或为「未知」 */
export function getMissingSongFields(song: {
  singer?: string | null
  lang?: string | null
  genre?: string | null
}): MissingSongField[] {
  const missing: MissingSongField[] = []
  if (isBlankOrUnknown(song.singer)) missing.push('歌手')
  if (songLangs(song).filter(l => !isBlankOrUnknown(l)).length === 0) missing.push('语种')
  if (songTags(song).filter(g => !isBlankOrUnknown(g)).length === 0) missing.push('曲风')
  return missing
}

/** 判断歌曲信息是否不完整（仅校验歌手、语种、曲风三项） */
export function isIncompleteSong(song: {
  singer?: string | null
  lang?: string | null
  genre?: string | null
}): boolean {
  return getMissingSongFields(song).length > 0
}

/** 判断歌曲是否为付费/SC 曲目（与观众侧筛选逻辑一致） */
export function isPaidSong(song: { paid?: string | null; sc?: string | number | null }): boolean {
  if (song.paid && song.paid.trim() !== '') return true
  if (song.sc !== undefined && song.sc !== null && String(song.sc).trim() !== '') {
    const n = Number(song.sc)
    return !Number.isNaN(n) && n > 0
  }
  return false
}
