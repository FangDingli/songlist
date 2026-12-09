/** 观众侧与后台共享默认主题种子色 */
export const DEFAULT_THEME = '#1677FF'

/** 主播 id 保留路径段（避免与静态资源/路由冲突） */
export const RESERVED_STREAMER_IDS = new Set([
  'api',
  'admin',
  'assets',
  'bg',
  'streamers',
  'songlist.xlsx',
  'favicon.ico'
])

export const AUDIT_ACTIONS = [
  'login_failed',
  'password_changed',
  'account_changed',
  'import_replaced',
  'published',
  'restored'
] as const

export const SONG_SOURCES = ['manual', 'excel', 'starlwr', '2some', 'suki'] as const

export const STREAMER_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/
export const UID_RE = /^\d{1,20}$/
export const HEX_COLOR_RE = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i
