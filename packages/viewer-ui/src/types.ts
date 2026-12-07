import {
  isBlankOrUnknown,
  isPaidSong,
  resolveDisplayField,
  songLangs,
  songTags,
  type AvatarLinkTarget
} from '@songlist/shared'

export { isBlankOrUnknown, isPaidSong, resolveDisplayField, songLangs, songTags }

export interface ViewerSong {
  id: number
  title: string
  singer: string
  lang: string
  genre?: string
  sc?: number | string
  paid?: string
  remark?: string
  video?: string
}

export interface ViewerMeta {
  title: string
  subtitle?: string
  avatar?: string
  avatarManual?: boolean
  avatarLinkTarget?: AvatarLinkTarget
  bg?: { mobile?: string; desktop?: string }
  mobileCols?: 1 | 2
  orderTemplate?: string
  /** 未填写字段（歌手/语种/曲风）在观众端的占位文案；留空则对应位置空着 */
  emptyFieldText?: string
  uid?: string
  liveroomId?: string
  userProfileUrl?: string
  liveUrl?: string
  favicon?: string
  theme?: string
  themeForced?: boolean
  songsUpdatedAt?: string
  aliases?: string[]
  order?: number
}

export interface ViewerFilterTag {
  name: string
  count: number
  kind: 'language' | 'genre' | 'paid' | 'free'
}

export const DEFAULT_VIEWER_META: ViewerMeta = {
  title: '点歌单',
  subtitle: '点击卡片复制点歌口令，回到直播间粘贴即可点歌',
  orderTemplate: '点歌 {title} {singer}'
}

/** 渲染点歌口令（忽略空白或历史「未知」占位并折叠多余空格） */
export function formatViewerOrder(
  song: Pick<ViewerSong, 'title' | 'singer' | 'lang' | 'genre'>,
  meta: ViewerMeta
): string {
  const tpl = meta.orderTemplate?.trim() || DEFAULT_VIEWER_META.orderTemplate!
  const singer = resolveDisplayField(song.singer, '')
  const lang = resolveDisplayField(song.lang, '')
  const tags = songTags(song)
    .filter(t => !isBlankOrUnknown(t))
    .join('、')
  return tpl
    .replaceAll('{title}', song.title)
    .replaceAll('{singer}', singer)
    .replaceAll('{lang}', lang)
    .replaceAll('{tags}', tags)
    .replace(/\s{2,}/g, ' ')
    .trim()
}

/** 运行时按行序补齐稳定前端 id（从 1 起） */
export function withViewerIds(raw: unknown): ViewerSong[] {
  if (!Array.isArray(raw)) throw new Error('歌曲数据格式非法')
  return raw.map((item, idx) => {
    const s = (item ?? {}) as Record<string, unknown>
    return {
      id: idx + 1,
      title: String(s.title ?? ''),
      singer: String(s.singer ?? ''),
      lang: String(s.lang ?? ''),
      genre: typeof s.genre === 'string' ? s.genre : '',
      ...(s.sc !== undefined && s.sc !== null && String(s.sc).trim() !== '' ? { sc: String(s.sc) } : {}),
      ...(typeof s.paid === 'string' && s.paid.trim() ? { paid: s.paid.trim() } : {}),
      ...(typeof s.remark === 'string' && s.remark.trim() ? { remark: s.remark.trim() } : {}),
      ...(typeof s.video === 'string' && s.video.trim() ? { video: s.video.trim() } : {})
    }
  })
}

/** 解析点击头像时的跳转链接与提示文案 */
export function resolveAvatarLink(meta: ViewerMeta): { href: string; label: string; kind: AvatarLinkTarget } | null {
  const uid = meta.uid?.trim()
  const liveroomId = meta.liveroomId?.trim()
  const profileUrl = meta.userProfileUrl?.trim() || (uid ? `https://space.bilibili.com/${uid}` : '')
  const liveUrl = meta.liveUrl?.trim() || (liveroomId ? `https://live.bilibili.com/${liveroomId}` : '')
  const target: AvatarLinkTarget = meta.avatarLinkTarget === 'profile' ? 'profile' : 'live'

  if (target === 'profile') {
    if (profileUrl) return { href: profileUrl, label: 'B 站主页', kind: 'profile' }
    if (liveUrl) return { href: liveUrl, label: '直播间', kind: 'live' }
    return null
  }

  if (liveUrl) return { href: liveUrl, label: '直播间', kind: 'live' }
  if (profileUrl) return { href: profileUrl, label: 'B 站主页', kind: 'profile' }
  return null
}
