import { deriveSeed, HEX_COLOR_RE } from '@songlist/shared'
import { AppError } from '../lib/errors'
import {
  isValidStarlwrHost,
  isValidStarlwrUid,
  type FetchLike,
  type ImportConfigPatch,
  type ParsedImport,
  type RawImportSong,
  type StarlwrSourceConfig
} from './types'

const STARLWR_ENDPOINT = 'https://api.starlwr.com/songlist/getView'
const TIMEOUT_MS = 15_000
const MAX_RESPONSE_BYTES = 20 * 1024 * 1024

const GUARD_NAMES: Record<number, string> = {
  1: '舰长',
  2: '提督',
  3: '总督'
}

function str(v: unknown): string {
  return String(v ?? '').trim()
}

function giftName(dict: Record<string, unknown>, id: unknown): string {
  const key = String(id)
  const g = dict[key]
  if (!g) return `礼物#${key}`
  if (typeof g === 'string') return g.trim() || `礼物#${key}`
  if (typeof g === 'object' && 'name' in g) {
    return str((g as { name?: unknown }).name) || `礼物#${key}`
  }
  return `礼物#${key}`
}

/** 将 starlwr / songlist.cc getView 响应转为统一 ParsedImport（不导入 UID 与背景图） */
export function parseStarlwrPayload(root: unknown, sourceLabel: string): ParsedImport {
  if (!root || typeof root !== 'object') {
    throw new AppError('UPSTREAM_ERROR', 502, 'songlist.cc 上游返回格式异常')
  }

  const obj = root as Record<string, unknown>
  if ('code' in obj && obj.code !== 0 && obj.code !== 200 && obj.code !== '0' && obj.code !== '200') {
    const msg = str(obj.msg ?? obj.message) || `code=${String(obj.code)}`
    throw new AppError('UPSTREAM_ERROR', 502, `songlist.cc 接口返回失败：${msg}`)
  }

  const data = (obj.data && typeof obj.data === 'object' ? obj.data : obj) as Record<string, unknown>
  if (!Array.isArray(data.songs)) {
    throw new AppError('UPSTREAM_ERROR', 502, 'songlist.cc 上游数据结构变化：缺少 songs 数组')
  }

  const warnings: string[] = []
  const configPatch: ImportConfigPatch = {}

  if (str(data.title)) configPatch.title = str(data.title)
  if (str(data.subTitle)) configPatch.subtitle = str(data.subTitle)
  if (str(data.face)) configPatch.avatar = str(data.face)

  const backColor = str(data.backColor)
  if (backColor && !/^#FFEBCD$/i.test(backColor) && HEX_COLOR_RE.test(backColor)) {
    configPatch.theme = deriveSeed(backColor)
  }

  if (str(data.command)) {
    configPatch.orderTemplate = `${str(data.command)} {title} {singer}`
  }

  if (data.roomId !== undefined && data.roomId !== null && /^\d{1,20}$/.test(str(data.roomId))) {
    configPatch.liveroomId = str(data.roomId)
  }

  if (str(data.backImage) || str(data.mobileBackImage)) {
    warnings.push('上游站点背景图不会自动导入，如需更换请在后台站点配置手动上传')
  }

  const giftDict =
    data.gifts && typeof data.gifts === 'object'
      ? (data.gifts as Record<string, unknown>)
      : ({} as Record<string, unknown>)
  const rows: RawImportSong[] = []

  for (const item of data.songs) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const title = str(rec.name)
    if (!title) continue

    const paidParts: string[] = []
    const pay = Number(rec.pay)
    if (Number.isFinite(pay) && pay > 0) {
      paidParts.push(`${pay % 1 === 0 ? Math.round(pay) : pay}SC`)
    }
    const guard = Number(rec.guard)
    if (Number.isFinite(guard) && guard > 0) {
      paidParts.push(GUARD_NAMES[guard] ?? `大航海${guard}`)
    }
    if (rec.gift) {
      paidParts.push(giftName(giftDict, rec.gift))
    }

    rows.push({
      title,
      singer: str(rec.singer),
      lang: str(rec.language),
      genre: str(rec.style),
      sc: null,
      paid: paidParts.join('、') || null,
      video: str(rec.video) || null,
      remark: str(rec.remark) || null
    })
  }

  return {
    sourceLabel,
    rows,
    ...(Object.keys(configPatch).length > 0 ? { configPatch } : {}),
    warnings
  }
}

export async function fetchStarlwrImport(
  config: StarlwrSourceConfig,
  opts: { fetcher?: FetchLike; timeoutMs?: number; maxBytes?: number } = {}
): Promise<ParsedImport> {
  const host = config.host.trim().toLowerCase()
  const uid = (config.uid ?? '').trim()

  if (!isValidStarlwrHost(host)) {
    throw new AppError(
      'VALIDATION_ERROR',
      422,
      'host 不在白名单内，仅允许 *.songlist.cc、*.starlwr.com 或 bot.starlwr.com',
      { field: 'host' }
    )
  }
  if (host === 'bot.starlwr.com' && !uid) {
    throw new AppError('VALIDATION_ERROR', 422, 'bot.starlwr.com 地址必须包含 uid 参数', { field: 'uid' })
  }
  if (uid && !isValidStarlwrUid(uid)) {
    throw new AppError('VALIDATION_ERROR', 422, 'uid 必须为 1–20 位纯数字', { field: 'uid' })
  }

  const fetcher: FetchLike = opts.fetcher ?? ((input, init) => fetch(input, init))
  const timeoutMs = opts.timeoutMs ?? TIMEOUT_MS
  const maxBytes = opts.maxBytes ?? MAX_RESPONSE_BYTES
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    // 遵循 starlwr/songlist.cc 三种线上地址的请求约定：
    // - bot.starlwr.com：{"url":"bot.starlwr.com","uid":"<纯数字字符串>"}
    // - *.songlist.cc / *.starlwr.com：未传 uid 时传 {"url":"<host>","uid":0}
    const bodyPayload: { url: string; uid: string | number } = {
      url: host,
      uid: uid ? uid : 0
    }
    const res = await fetcher(STARLWR_ENDPOINT, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bodyPayload),
      signal: controller.signal
    })

    if (res.status >= 300 && res.status < 400) {
      throw new AppError('UPSTREAM_ERROR', 502, 'songlist.cc 接口发生非预期重定向，已拒绝跟随')
    }
    if (!res.ok) {
      throw new AppError('UPSTREAM_ERROR', 502, `songlist.cc 接口请求失败（HTTP ${res.status}）`)
    }

    const buf = await res.arrayBuffer()
    if (buf.byteLength > maxBytes) {
      throw new AppError('UPSTREAM_ERROR', 502, 'songlist.cc 响应体积超过 20MB 上限')
    }

    let json: unknown
    try {
      json = JSON.parse(new TextDecoder().decode(buf))
    } catch {
      throw new AppError('UPSTREAM_ERROR', 502, 'songlist.cc 返回内容不是合法 JSON')
    }

    return parseStarlwrPayload(json, `songlist.cc (${host})`)
  } catch (err) {
    if (err instanceof AppError) throw err
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new AppError('UPSTREAM_ERROR', 502, '连接 songlist.cc 超时，请稍后重试')
    }
    const detail = err instanceof Error ? err.message : String(err)
    throw new AppError('UPSTREAM_ERROR', 502, `请求 songlist.cc 失败：${detail}`)
  } finally {
    clearTimeout(timer)
  }
}
