/** 头像动态解析服务（307 重定向到 B 站头像），跟随主播更换头像 */
const BILIBILI_AVATAR_API = 'https://workers.vrp.moe/api/bilibili/avatar'

export interface ViewerAvatarMeta {
  uid?: string
  avatar?: string
  avatarManual?: boolean
}

export function resolveViewerAvatar(meta: ViewerAvatarMeta): string {
  const uid = meta.uid?.trim()
  if (uid && !meta.avatarManual) return `${BILIBILI_AVATAR_API}/${uid}`
  return meta.avatar?.trim() ?? ''
}

export function viewerAvatarCandidates(meta: ViewerAvatarMeta): string[] {
  return [...new Set([resolveViewerAvatar(meta), meta.avatar?.trim() ?? ''].filter(Boolean))]
}

export function viewerAvatarThumb(url: string | undefined, size = '100w_100h'): string {
  if (!url) return ''
  if (!/^https?:\/\/[^/]*hdslb\.com\//.test(url)) return url
  return url.includes('@') ? url : `${url}@${size}.webp`
}

export function viewerAvatarFallbackBg(avatar: string | undefined): string | undefined {
  const url = viewerAvatarThumb(avatar?.trim())
  return url ? `url("${url}")` : undefined
}
