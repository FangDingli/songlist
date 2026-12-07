import { reactive } from 'vue'
import { ApiError, eden, unwrap } from '../api/client'

export interface PublicAccount {
  id: number
  uid: string
  role: 'user' | 'admin'
  mustChangePassword: boolean
}

export interface AuthStreamerRef {
  id: string
  title: string
  dirty: boolean
}

export interface StreamerSummary {
  id: string
  title: string
  subtitle: string | null
  theme: string | null
  avatar: string | null
  avatarManual: boolean
  accountUid: string
  accountStatus: 'active' | 'disabled'
  displayOrder: number | null
  songCount: number
  dataRev: number
  publishedRev: number
  dirty: boolean
  lastPublishedAt: string | null
  updatedAt: string
}

export interface BackgroundSlot {
  id: number
  slot: 'desktop' | 'mobile'
  hash: string
  width: number
  height: number
  bytes: number
  url: string
  previewUrl: string
  originalPreviewUrl: string
  createdAt: string
}

export interface StreamerDetail {
  id: string
  title: string
  subtitle: string | null
  avatar: string | null
  avatarManual: boolean
  avatarLinkTarget: 'live' | 'profile'
  mobileCols: 1 | 2
  orderTemplate: string | null
  emptyFieldText: string | null
  liveroomId: string | null
  favicon: string | null
  theme: string | null
  themeForced: boolean
  aliases: string[]
  songsUpdatedAt: string | null
  account: { id: number; uid: string }
  background: {
    id: number
    hash: string
    width: number
    height: number
    bytes: number
    mobileUrl: string
    desktopUrl: string
    createdAt: string
  } | null
  backgrounds: {
    desktop: BackgroundSlot | null
    mobile: BackgroundSlot | null
  }
  songCount: number
  dataRev: number
  publishedRev: number
  dirty: boolean
  lastPublishedAt: string | null
  createdAt: string
  updatedAt: string
}

/** 模块级响应式鉴权与当前主播状态（不使用 Pinia） */
export const auth = reactive({
  loaded: false,
  account: null as PublicAccount | null,
  streamers: [] as AuthStreamerRef[],
  current: null as StreamerDetail | null,
  /** 主动点击「修改密码」弹窗开关；首登强制改密由 account.mustChangePassword 自动驱动 */
  passwordModalOpen: false
})

export function logoutLocal(): void {
  auth.account = null
  auth.streamers = []
  auth.current = null
  auth.passwordModalOpen = false
  auth.loaded = true
}

/** 根据当前角色返回默认落地路径：普通主播直达歌曲页，管理员进主播总览 */
export function getDefaultHomePath(): string {
  if (auth.account?.role === 'user' && auth.streamers.length > 0) {
    return `/streamers/${auth.streamers[0]!.id}/songs`
  }
  return '/'
}

export async function loadMe(): Promise<boolean> {
  try {
    const data = await unwrap(eden.api.auth.me.get(), { skipGlobalRedirect: true })
    auth.account = data.account
    auth.streamers = data.streamers
    auth.loaded = true
    return true
  } catch (err) {
    if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
      logoutLocal()
      return false
    }
    auth.loaded = true
    return false
  }
}

export async function login(identifier: string, password: string): Promise<void> {
  const data = await unwrap(eden.api.auth.login.post({ identifier, password }), {
    skipGlobalRedirect: true
  })
  auth.account = data.account
  auth.streamers = data.streamers
  auth.current = null
  auth.loaded = true
}

export async function logout(): Promise<void> {
  try {
    await unwrap(eden.api.auth.logout.post(), { skipGlobalRedirect: true })
  } catch {
    /* 即使会话已失效也照常清理本地状态 */
  } finally {
    logoutLocal()
  }
}

export async function loadStreamerDetail(id: string): Promise<StreamerDetail> {
  const detail = await unwrap(eden.api.streamers({ id }).get())
  auth.current = detail
  syncStreamerRef(detail.id, { title: detail.title, dirty: detail.dirty })
  return detail
}

export function syncStreamerRef(id: string, patch: Partial<{ title: string; dirty: boolean }>): void {
  const target = auth.streamers.find(s => s.id === id)
  if (target) {
    if (patch.title !== undefined) target.title = patch.title
    if (patch.dirty !== undefined) target.dirty = patch.dirty
  }
  if (auth.current?.id === id) {
    if (patch.title !== undefined) auth.current.title = patch.title
    if (patch.dirty !== undefined) auth.current.dirty = patch.dirty
  }
}

export function canAccessStreamer(id: string): boolean {
  if (!auth.account) return false
  if (auth.account.role === 'admin') return true
  return auth.streamers.some(s => s.id === id.toLowerCase())
}
