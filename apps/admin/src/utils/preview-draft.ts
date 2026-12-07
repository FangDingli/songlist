import type { AvatarLinkTarget } from '@songlist/shared'

/** 站点配置页尚未保存时写入 sessionStorage 的预览草稿结构（仅跨同源新标签页预览读取） */
export interface SettingsPreviewDraft {
  title: string
  subtitle?: string
  avatar?: string
  avatarManual?: boolean
  avatarLinkTarget?: AvatarLinkTarget
  theme?: string
  themeForced?: boolean
  orderTemplate?: string
  emptyFieldText?: string
  favicon?: string
  mobileCols?: 1 | 2
  savedAt: number
}

function draftKey(streamerId: string): string {
  return `songlist-admin:preview-draft:${streamerId.toLowerCase()}`
}

export function savePreviewDraft(streamerId: string, draft: Omit<SettingsPreviewDraft, 'savedAt'>): void {
  try {
    const payload: SettingsPreviewDraft = {
      ...draft,
      savedAt: Date.now()
    }
    // 使用 localStorage 以便新打开的同源标签页能读取到表单草稿（sessionStorage 在 window.open + noopener 下不共享）
    window.localStorage.setItem(draftKey(streamerId), JSON.stringify(payload))
  } catch {
    /* 无痕模式或存储配额受限时降级为纯后端预览 */
  }
}

export function loadPreviewDraft(streamerId: string): SettingsPreviewDraft | null {
  try {
    const raw = window.localStorage.getItem(draftKey(streamerId))
    if (!raw) return null
    const parsed = JSON.parse(raw) as SettingsPreviewDraft
    // 超过 30 分钟的草稿视为过期，自动忽略
    if (!parsed || typeof parsed.savedAt !== 'number' || Date.now() - parsed.savedAt > 30 * 60 * 1000) {
      window.localStorage.removeItem(draftKey(streamerId))
      return null
    }
    return parsed
  } catch {
    return null
  }
}

export function clearPreviewDraft(streamerId: string): void {
  try {
    window.localStorage.removeItem(draftKey(streamerId))
  } catch {
    /* ignore */
  }
}
