import { AppError } from '../lib/errors'
import { isValidSukiSlug, type FetchLike, type ParsedImport, type RawImportSong, type SukiSourceConfig } from './types'

const SUKI_BASE_URL = 'https://suki.live'
const TIMEOUT_MS = 15_000
const MAX_RESPONSE_BYTES = 20 * 1024 * 1024

const FREE_ACCESS_VALUES = new Set(['免费', 'free', '无', 'none', '公开'])

interface SukiRawItem {
  title?: unknown
  artist?: unknown
  language?: unknown
  genre?: unknown
  access?: unknown
  note?: unknown
  added_at?: unknown
}

function str(v: unknown): string {
  return String(v ?? '').trim()
}

function joinListOrStr(v: unknown, sep: string): string {
  if (Array.isArray(v)) {
    return v.map(str).filter(Boolean).join(sep)
  }
  return str(v)
}

/** 将 suki.live playlist.json 响应转换为统一 ParsedImport */
export function parseSukiPayload(root: unknown, sourceLabel: string): ParsedImport {
  let rawItems: unknown = null
  if (Array.isArray(root)) {
    rawItems = root
  } else if (root && typeof root === 'object') {
    const obj = root as Record<string, unknown>
    rawItems = obj.items ?? obj.songs ?? obj.playlist ?? obj.data
  }

  if (!Array.isArray(rawItems)) {
    throw new AppError('UPSTREAM_ERROR', 502, 'suki.live 返回数据格式异常，未找到歌曲列表')
  }

  const rows: RawImportSong[] = []
  for (const item of rawItems) {
    if (!item || typeof item !== 'object') continue
    const rec = item as SukiRawItem
    const title = str(rec.title)
    if (!title) continue

    const access = str(rec.access)
    const paid = access && !FREE_ACCESS_VALUES.has(access.toLowerCase()) ? access : null
    const note = str(rec.note)
    const remark = note && note !== '无' ? note : null

    rows.push({
      title,
      singer: joinListOrStr(rec.artist, '、'),
      lang: joinListOrStr(rec.language, '/'),
      genre: joinListOrStr(rec.genre, '/'),
      sc: null,
      paid,
      remark,
      video: null
    })
  }

  return {
    sourceLabel,
    rows,
    warnings: []
  }
}

export async function fetchSukiImport(
  config: SukiSourceConfig,
  opts: { fetcher?: FetchLike; timeoutMs?: number; maxBytes?: number } = {}
): Promise<ParsedImport> {
  const slug = config.slug.trim().toLowerCase()
  if (!isValidSukiSlug(slug)) {
    throw new AppError('VALIDATION_ERROR', 422, 'suki.live 主播标识仅允许 1–32 位小写字母、数字或连字符', {
      field: 'slug'
    })
  }

  const fetcher: FetchLike = opts.fetcher ?? ((input, init) => fetch(input, init))
  const timeoutMs = opts.timeoutMs ?? TIMEOUT_MS
  const maxBytes = opts.maxBytes ?? MAX_RESPONSE_BYTES
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const url = `${SUKI_BASE_URL}/u/${encodeURIComponent(slug)}/playlist.json?t=${Date.now()}`
    const res = await fetcher(url, {
      method: 'GET',
      redirect: 'manual',
      headers: { Accept: 'application/json' },
      signal: controller.signal
    })

    if (res.status >= 300 && res.status < 400) {
      throw new AppError('UPSTREAM_ERROR', 502, 'suki.live 接口发生非预期重定向，请确认歌单网址是否有效')
    }
    if (res.status === 404) {
      throw new AppError('UPSTREAM_ERROR', 502, `未在 suki.live 找到「${slug}」的歌单，请检查网址是否拼写正确`)
    }
    if (!res.ok) {
      throw new AppError('UPSTREAM_ERROR', 502, `请求 suki.live 失败（HTTP ${res.status}）`)
    }

    const buf = await res.arrayBuffer()
    if (buf.byteLength > maxBytes) {
      throw new AppError('UPSTREAM_ERROR', 502, 'suki.live 歌单数据体积超过 20MB 上限')
    }

    let json: unknown
    try {
      json = JSON.parse(new TextDecoder().decode(buf))
    } catch {
      throw new AppError('UPSTREAM_ERROR', 502, 'suki.live 返回内容不是有效的 JSON 歌单')
    }

    return parseSukiPayload(json, `suki.live (${slug}.suki.live)`)
  } catch (err) {
    if (err instanceof AppError) throw err
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new AppError('UPSTREAM_ERROR', 502, '连接 suki.live 超时，请稍后重试')
    }
    const detail = err instanceof Error ? err.message : String(err)
    throw new AppError('UPSTREAM_ERROR', 502, `请求 suki.live 失败：${detail}`)
  } finally {
    clearTimeout(timer)
  }
}
