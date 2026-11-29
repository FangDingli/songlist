import { RESERVED_STREAMER_IDS, STREAMER_ID_RE } from './constants'

/**
 * 归一化歌名：全半角统一、去零宽字符、压缩连续空白、转小写。
 * 不做繁简转换或标点剔除，宁可多提示不可错合并。
 */
export function normalizeTitle(title: string): string {
  return title
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
}

/** 规范化主播 id（小写 ASCII slug） */
export function normalizeId(id: string): string {
  return id.normalize('NFKC').trim().toLowerCase()
}

/** 校验主播 id 是否符合小写 ASCII slug 规范且非保留段 */
export function isValidStreamerId(id: string): boolean {
  const norm = normalizeId(id)
  if (!STREAMER_ID_RE.test(norm)) return false
  return !RESERVED_STREAMER_IDS.has(norm)
}

/** 规范化别名（用于全局唯一去重键，与前端大小写不敏感匹配一致） */
export function normalizeAlias(alias: string): string {
  return alias.normalize('NFKC').trim().toLowerCase()
}
