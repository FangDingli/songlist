export type ViewerRoute =
  | { kind: 'landing' }
  | { kind: 'songlist'; streamerId: string }
  | { kind: 'overlay'; streamerId: string }

function decodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    /* 编码异常时按原样匹配 */
    return raw
  }
}

/**
 * 解析观众端路径：
 * - `/` → 系统介绍页（landing）
 * - `/<id>/overlay` → OBS 透明无缝滚动歌单页（overlay）
 * - `/<id>`（或其他路径）→ 主播歌单展示页（songlist）
 */
export function getViewerRoute(pathname = window.location.pathname): ViewerRoute {
  const segments = pathname
    .split('/')
    .map(s => s.trim())
    .filter(Boolean)

  if (segments.length === 0) return { kind: 'landing' }

  const streamerId = decodeSegment(segments[0]!).toLowerCase()
  const sub = segments[1]?.toLowerCase() ?? ''
  if (sub === 'overlay') {
    return { kind: 'overlay', streamerId }
  }
  return { kind: 'songlist', streamerId }
}

/**
 * 从路径解析主播 id：example.com/xxx → xxx，支持中文（浏览器会百分号编码，
 * 此处解码还原）；根路径返回 null（渲染系统介绍页）。
 */
export function getStreamerId(): string | null {
  const route = getViewerRoute()
  return route.kind === 'landing' ? null : route.streamerId
}
