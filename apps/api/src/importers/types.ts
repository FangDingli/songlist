import { UID_RE } from '@songlist/shared'

export type ImportSourceType = 'excel' | 'starlwr' | '2some' | 'suki'
export type RemoteSourceType = 'starlwr' | '2some' | 'suki'
export type ImportMode = 'append' | 'replace'
export type ImportDecisionType = 'pending' | 'skip' | 'add_anyway' | 'reuse' | 'force_new'
export type ImportBatchStatus = 'parsed' | 'previewed' | 'applied' | 'cancelled' | 'expired'

export const SONG_MERGE_FIELDS = ['title', 'singer', 'lang', 'genre', 'sc', 'paid', 'remark', 'video'] as const
export type SongMergeField = (typeof SONG_MERGE_FIELDS)[number]

/** 2some.ren 上游 getSongList 的默认 Next-Action ID（上游改版时由管理员在来源配置中覆盖） */
export const DEFAULT_2SOME_NEXT_ACTION_ID = '78614605db2f148df9c8a95462058ea4345b734082'

export const STARLWR_HOST_PATTERNS = [
  /^[a-z0-9-]+\.songlist\.cc$/i,
  /^[a-z0-9-]+\.starlwr\.com$/i,
  /^bot\.starlwr\.com$/i
] as const

export const TWOSOME_SLUG_RE = /^[a-z0-9-]{1,32}$/
export const SUKI_SLUG_RE = /^[a-z0-9-]{1,32}$/

const RESERVED_STARLWR_HOSTS = new Set([
  'songlist.cc',
  'www.songlist.cc',
  'starlwr.com',
  'www.starlwr.com',
  'api.starlwr.com'
])

export interface RawImportSong {
  title: string
  singer: string
  lang: string
  genre: string
  sc: string | null
  paid: string | null
  remark: string | null
  video: string | null
}

/** 导入可同步的站点配置白名单（禁止 uid / aliases / displayOrder / 背景图） */
export interface ImportConfigPatch {
  title?: string
  subtitle?: string | null
  avatar?: string | null
  avatarManual?: boolean
  theme?: string | null
  themeForced?: boolean
  mobileCols?: 1 | 2
  orderTemplate?: string | null
  liveroomId?: string | null
}

export interface ParsedImport {
  sourceLabel: string
  rows: RawImportSong[]
  configPatch?: ImportConfigPatch
  warnings: string[]
}

export interface StarlwrSourceConfig {
  host: string
  uid?: string
}

export interface TwosomeSourceConfig {
  slug: string
  nextActionId: string
}

export interface SukiSourceConfig {
  slug: string
}

export type ImportSourceConfig = StarlwrSourceConfig | TwosomeSourceConfig | SukiSourceConfig

export function isValidStarlwrHost(host: string): boolean {
  const trimmed = host.trim().toLowerCase()
  if (
    !trimmed ||
    trimmed.includes('/') ||
    trimmed.includes('?') ||
    trimmed.includes(':') ||
    trimmed.includes('@') ||
    RESERVED_STARLWR_HOSTS.has(trimmed)
  ) {
    return false
  }
  return STARLWR_HOST_PATTERNS.some(re => re.test(trimmed))
}

export function isValidStarlwrUid(uid: string): boolean {
  return UID_RE.test(uid.trim())
}

export function isValidTwosomeSlug(slug: string): boolean {
  return TWOSOME_SLUG_RE.test(slug.trim().toLowerCase())
}

export function isValidSukiSlug(slug: string): boolean {
  return SUKI_SLUG_RE.test(slug.trim().toLowerCase())
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>
