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
        .map((s) => s.trim())
        .filter(Boolean),
    ),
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

/** 判断歌曲是否为付费/SC 曲目（与观众侧筛选逻辑一致） */
export function isPaidSong(song: { paid?: string | null; sc?: string | number | null }): boolean {
  if (song.paid && song.paid.trim() !== '') return true
  if (song.sc !== undefined && song.sc !== null && String(song.sc).trim() !== '') {
    const n = Number(song.sc)
    return !Number.isNaN(n) && n > 0
  }
  return false
}
