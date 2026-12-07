import type { AUDIT_ACTIONS, SONG_SOURCES } from './constants'

export type Role = 'user' | 'admin'
export type AccountStatus = 'active' | 'disabled'
export type AuditAction = (typeof AUDIT_ACTIONS)[number]
export type SongSource = (typeof SONG_SOURCES)[number]
export type AvatarLinkTarget = 'live' | 'profile'
export type BackgroundSlot = 'both' | 'desktop' | 'mobile'

/** 发布产物 streamers/<id>/config.json（v1 契约，与观众侧 StreamerMeta 对齐） */
export interface PublishedConfig {
  title: string
  subtitle?: string
  avatar?: string
  avatarManual?: boolean
  /** 观众端点击头像跳转目标：live = 直播间（默认），profile = 主播 B 站主页 */
  avatarLinkTarget?: AvatarLinkTarget
  mobileCols?: 1 | 2
  bg?: {
    mobile?: string
    desktop?: string
  }
  orderTemplate?: string
  /** 观众端未填写字段（歌手/语种/曲风）的占位文案；缺省或空串表示不显示 */
  emptyFieldText?: string
  uid: string
  userProfileUrl: string
  liveroomId?: string
  liveUrl?: string
  favicon?: string
  theme?: string
  themeForced?: boolean
  aliases?: string[]
  songsUpdatedAt?: string
}

/** 发布产物 streamers/<id>/songs.json 单条结构（v1 契约） */
export interface PublishedSong {
  title: string
  singer: string
  lang: string
  genre: string
  sc?: string
  paid?: string
  remark?: string
  video?: string
}

/** 发布产物 streamers.json 单项结构 */
export interface ManifestEntry {
  id: string
  config: PublishedConfig
}

/** API 统一错误码（BACKEND-IMPLEMENTATION.md 5.12） */
export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'INVALID_CREDENTIALS'
  | 'ACCOUNT_DISABLED'
  | 'PASSWORD_CHANGE_REQUIRED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'DUPLICATE_UID'
  | 'DUPLICATE_STREAMER_ID'
  | 'DUPLICATE_ALIAS'
  | 'CONFLICT'
  | 'PUBLISH_LOCKED'
  | 'IMPORT_LOCKED'
  | 'IMPORT_EXPIRED'
  | 'PUBLISH_BLOCKED_EMPTY'
  | 'IMPORT_PENDING_DECISIONS'
  | 'PAYLOAD_TOO_LARGE'
  | 'IMAGE_TOO_LARGE'
  | 'QUOTA_EXCEEDED'
  | 'IMAGE_INVALID'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'RATE_LIMITED'
  | 'UPSTREAM_ERROR'
  | 'DB_BUSY'
  | 'INTERNAL'

export interface ApiErrorBody {
  error: {
    code: ErrorCode
    message: string
    details?: unknown
  }
}

export interface PaginatedResult<T> {
  items: T[]
  total: number
  page: number
  pageSize: number
}
