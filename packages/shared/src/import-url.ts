import { UID_RE } from './constants'

export type ExternalSonglistType = 'starlwr' | '2some' | 'suki'

export interface ParsedStarlwrUrl {
  ok: true
  type: 'starlwr'
  label: string
  displayUrl: string
  summary: string
  config: {
    host: string
    uid: string
  }
}

export interface ParsedTwosomeUrl {
  ok: true
  type: '2some'
  label: string
  displayUrl: string
  summary: string
  config: {
    slug: string
  }
}

export interface ParsedSukiUrl {
  ok: true
  type: 'suki'
  label: string
  displayUrl: string
  summary: string
  config: {
    slug: string
  }
}

export interface ParsedExternalUrlError {
  ok: false
  reason: string
}

export type ParsedExternalSonglistUrl = ParsedStarlwrUrl | ParsedTwosomeUrl | ParsedSukiUrl | ParsedExternalUrlError

const STARLWR_SUBDOMAIN_RE = /^[a-z0-9-]+\.(songlist\.cc|starlwr\.com)$/i
const SUKI_SUBDOMAIN_RE = /^[a-z0-9-]+\.suki\.live$/i
const SLUG_RE = /^[a-z0-9-]{1,32}$/

const RESERVED_STARLWR_HOSTS = new Set([
  'songlist.cc',
  'www.songlist.cc',
  'starlwr.com',
  'www.starlwr.com',
  'api.starlwr.com'
])

interface ParsedBasicUrl {
  hostname: string
  pathname: string
  searchParams: Map<string, string>
}

/** 零宿主依赖的轻量化 HTTP(S) URL 解析器（兼容纯 ES lib 的 @songlist/shared） */
function parseHttpUrl(input: string): ParsedBasicUrl | null {
  const withoutScheme = input.replace(/^https?:\/\//i, '')
  if (!withoutScheme) return null

  const hashIdx = withoutScheme.indexOf('#')
  const beforeHash = hashIdx >= 0 ? withoutScheme.slice(0, hashIdx) : withoutScheme

  const queryIdx = beforeHash.indexOf('?')
  const hostAndPath = queryIdx >= 0 ? beforeHash.slice(0, queryIdx) : beforeHash
  const queryStr = queryIdx >= 0 ? beforeHash.slice(queryIdx + 1) : ''

  const slashIdx = hostAndPath.indexOf('/')
  const rawHostPort = slashIdx >= 0 ? hostAndPath.slice(0, slashIdx) : hostAndPath
  const pathname = slashIdx >= 0 ? hostAndPath.slice(slashIdx) : '/'

  // 禁止 userinfo (@) 或非法空白字符
  if (!rawHostPort || rawHostPort.includes('@') || /\s/.test(rawHostPort)) return null

  const colonIdx = rawHostPort.indexOf(':')
  let hostname = rawHostPort
  if (colonIdx >= 0) {
    const port = rawHostPort.slice(colonIdx + 1)
    if (!/^\d{1,5}$/.test(port)) return null
    hostname = rawHostPort.slice(0, colonIdx)
  }
  hostname = hostname.toLowerCase()
  if (!hostname || !/^[a-z0-9.-]+$/.test(hostname)) return null

  const searchParams = new Map<string, string>()
  if (queryStr) {
    for (const pair of queryStr.split('&')) {
      if (!pair) continue
      const eqIdx = pair.indexOf('=')
      const rawKey = eqIdx >= 0 ? pair.slice(0, eqIdx) : pair
      const rawVal = eqIdx >= 0 ? pair.slice(eqIdx + 1) : ''
      try {
        const key = decodeURIComponent(rawKey.replace(/\+/g, ' '))
        const val = decodeURIComponent(rawVal.replace(/\+/g, ' '))
        if (!searchParams.has(key)) searchParams.set(key, val)
      } catch {
        if (!searchParams.has(rawKey)) searchParams.set(rawKey, rawVal)
      }
    }
  }

  return { hostname, pathname, searchParams }
}

/**
 * 解析并校验用户直接粘贴的外部歌单网址（前后端共用，保证校验规则 100% 一致）。
 * 支持：
 * 1. songlist.cc / starlwr.com：
 *    - https://bot.starlwr.com/songlist?uid=514442152（必须带纯数字 uid）
 *    - https://shio.songlist.cc/（uid 可省略，请求时默认传 0）
 *    - https://shiro.starlwr.com/（uid 可省略，请求时默认传 0）
 * 2. 2some.ren：
 *    - https://2some.ren/<slug>/songs（或 https://2some.ren/<slug>）
 * 3. suki.live：
 *    - https://<slug>.suki.live/（或 https://suki.live/u/<slug>）
 */
export function parseExternalSonglistUrl(rawInput: string): ParsedExternalSonglistUrl {
  const trimmed = rawInput.trim()
  if (!trimmed) {
    return { ok: false, reason: '请粘贴你要导入的歌单网址' }
  }

  const schemeMatch = trimmed.match(/^([a-z][a-z0-9+.-]*):\/\//i)
  if (schemeMatch && schemeMatch[1]!.toLowerCase() !== 'http' && schemeMatch[1]!.toLowerCase() !== 'https') {
    return { ok: false, reason: '仅支持 http 或 https 开头的歌单网址' }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !schemeMatch) {
    return { ok: false, reason: '网址格式不正确，请粘贴完整的歌单地址' }
  }

  const parsed = parseHttpUrl(schemeMatch ? trimmed : `https://${trimmed}`)
  if (!parsed) {
    return { ok: false, reason: '网址格式不正确，请检查是否复制完整' }
  }

  const host = parsed.hostname
  if (!host || !host.includes('.')) {
    return { ok: false, reason: '网址格式不正确，请粘贴包含域名的完整歌单地址' }
  }

  // 1) songlist.cc / starlwr.com
  if (host === 'bot.starlwr.com') {
    const uid = parsed.searchParams.get('uid')?.trim() ?? ''
    if (!uid) {
      return {
        ok: false,
        reason:
          'bot.starlwr.com 地址缺少 uid 参数，请粘贴包含 ?uid=数字 的完整网址（如 https://bot.starlwr.com/songlist?uid=514442152）'
      }
    }
    if (!UID_RE.test(uid)) {
      return {
        ok: false,
        reason: '地址中的 uid 参数必须为 1–20 位纯数字，请检查粘贴的网址是否完整'
      }
    }
    return {
      ok: true,
      type: 'starlwr',
      label: 'songlist.cc',
      displayUrl: `https://bot.starlwr.com/songlist?uid=${uid}`,
      summary: `已识别为 songlist.cc（bot.starlwr.com，UID：${uid}）`,
      config: { host: 'bot.starlwr.com', uid }
    }
  }

  if (RESERVED_STARLWR_HOSTS.has(host)) {
    return {
      ok: false,
      reason:
        '请粘贴具体主播的专属歌单网址（如 https://shio.songlist.cc/ 或 https://shiro.starlwr.com/），而不是主站首页'
    }
  }

  if (STARLWR_SUBDOMAIN_RE.test(host)) {
    const uid = parsed.searchParams.get('uid')?.trim() ?? ''
    if (uid && !UID_RE.test(uid)) {
      return {
        ok: false,
        reason: '地址中的 uid 参数必须为 1–20 位纯数字，请检查网址'
      }
    }
    const label = host.endsWith('.songlist.cc') ? 'songlist.cc' : 'starlwr.com'
    return {
      ok: true,
      type: 'starlwr',
      label,
      displayUrl: uid ? `https://${host}/?uid=${uid}` : `https://${host}/`,
      summary: uid ? `已识别为 ${label}（${host}，UID：${uid}）` : `已识别为 ${label}（${host}）`,
      config: { host, uid }
    }
  }

  // 2) 2some.ren
  if (host === '2some.ren' || host === 'www.2some.ren') {
    const segments = parsed.pathname.split('/').filter(Boolean)
    const slug = segments[0]?.trim().toLowerCase() ?? ''
    if (!slug) {
      return {
        ok: false,
        reason: '2some.ren 地址缺少主播路径，请粘贴包含主播标识的歌单网址（如 https://2some.ren/moling/songs）'
      }
    }
    if (!SLUG_RE.test(slug)) {
      return {
        ok: false,
        reason: '2some.ren 地址中的主播标识格式不正确，请确认复制了正确的歌单网址'
      }
    }
    return {
      ok: true,
      type: '2some',
      label: '2some.ren',
      displayUrl: `https://2some.ren/${slug}/songs`,
      summary: `已识别为 2some.ren（主播标识：${slug}）`,
      config: { slug }
    }
  }

  // 3) suki.live
  if (host === 'suki.live' || host === 'www.suki.live' || host === 'api.suki.live') {
    const segments = parsed.pathname.split('/').filter(Boolean)
    if (segments[0]?.toLowerCase() === 'u' && segments[1]) {
      const slug = segments[1].trim().toLowerCase()
      if (!SLUG_RE.test(slug)) {
        return {
          ok: false,
          reason: 'suki.live 地址中的主播标识格式不正确，请确认复制了正确的歌单网址'
        }
      }
      return {
        ok: true,
        type: 'suki',
        label: 'suki.live',
        displayUrl: `https://${slug}.suki.live/`,
        summary: `已识别为 suki.live（${slug}.suki.live）`,
        config: { slug }
      }
    }
    return {
      ok: false,
      reason: 'suki.live 地址缺少主播标识，请粘贴专属歌单网址（如 https://xitang.suki.live/）'
    }
  }

  if (SUKI_SUBDOMAIN_RE.test(host)) {
    const slug = host.slice(0, -'.suki.live'.length)
    if (!SLUG_RE.test(slug)) {
      return {
        ok: false,
        reason: 'suki.live 地址中的主播标识格式不正确，请确认复制了正确的歌单网址'
      }
    }
    return {
      ok: true,
      type: 'suki',
      label: 'suki.live',
      displayUrl: `https://${slug}.suki.live/`,
      summary: `已识别为 suki.live（${slug}.suki.live）`,
      config: { slug }
    }
  }

  return {
    ok: false,
    reason: '暂不支持该网站的歌单地址，目前支持 songlist.cc、starlwr.com、2some.ren 和 suki.live'
  }
}

/** 将已保存的外部来源配置还原为可读网址，供前端展示与一键回填 */
export function formatExternalSourceUrl(
  type: ExternalSonglistType,
  config: { host?: string; uid?: string; slug?: string }
): string {
  if (type === 'starlwr') {
    const host = (config.host ?? '').trim().toLowerCase()
    const uid = (config.uid ?? '').trim()
    if (!host) return ''
    if (host === 'bot.starlwr.com') {
      return uid ? `https://bot.starlwr.com/songlist?uid=${uid}` : 'https://bot.starlwr.com/songlist'
    }
    return uid ? `https://${host}/?uid=${uid}` : `https://${host}/`
  }
  if (type === '2some') {
    const slug = (config.slug ?? '').trim().toLowerCase()
    return slug ? `https://2some.ren/${slug}/songs` : ''
  }
  const slug = (config.slug ?? '').trim().toLowerCase()
  return slug ? `https://${slug}.suki.live/` : ''
}
