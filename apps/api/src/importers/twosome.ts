import { AppError } from '../lib/errors'
import {
  isValidTwosomeSlug,
  type FetchLike,
  type ParsedImport,
  type RawImportSong,
  type TwosomeSourceConfig
} from './types'

const TWOSOME_API_BASE = 'https://2some.ren'
const PAGE_SIZE = 50
const MAX_PAGES = 40
const DEFAULT_DELAY_MS = 800
const DEFAULT_TOTAL_TIMEOUT_MS = 60_000
const MAX_PAGE_BYTES = 5 * 1024 * 1024

const GUARD_NAMES: Record<string, string> = {
  captain: '舰长',
  commander: '提督',
  governor: '总督'
}

interface TwosomeRawItem {
  id?: string | number
  songName?: unknown
  singers?: unknown
  singer?: unknown
  language?: unknown
  genre?: unknown
  sc?: unknown
  guardLevel?: unknown
  memo?: unknown
}

function str(v: unknown): string {
  return String(v ?? '').trim()
}

/** 解析 2some.ren 的 Next.js RSC 流式响应，定位 `1:` 数据行并提取 items */
export function parseTwosomeRscPage(rscText: string): TwosomeRawItem[] {
  let payload: unknown = null
  for (const rawLine of rscText.split(/\r?\n/)) {
    if (rawLine.startsWith('1:')) {
      try {
        payload = JSON.parse(rawLine.slice(2))
      } catch {
        throw new AppError('UPSTREAM_ERROR', 502, '2some.ren 响应行解析失败，请检查上游是否改版或更新 nextActionId')
      }
      break
    }
  }

  if (!payload || typeof payload !== 'object' || !Array.isArray((payload as { items?: unknown }).items)) {
    throw new AppError(
      'UPSTREAM_ERROR',
      502,
      '2some.ren 返回结构异常（未找到 items 列表），请检查来源配置中的 nextActionId'
    )
  }

  return (payload as { items: TwosomeRawItem[] }).items
}

export function mapTwosomeItem(item: TwosomeRawItem): RawImportSong | null {
  const title = str(item.songName)
  if (!title) return null

  const singerList = Array.isArray(item.singers)
    ? item.singers.map(str).filter(Boolean)
    : str(item.singer)
      ? [str(item.singer)]
      : []

  const paidParts: string[] = []
  const sc = Number(item.sc)
  if (Number.isFinite(sc) && sc > 0) {
    paidParts.push(`${sc % 1 === 0 ? Math.round(sc) : sc}SC`)
  }

  const guardLevel = str(item.guardLevel)
  if (guardLevel && guardLevel !== 'none') {
    paidParts.push(GUARD_NAMES[guardLevel] ?? guardLevel)
  }

  const memo = str(item.memo)
  const remark = memo && memo !== '无' ? memo : null

  return {
    title,
    singer: singerList.join('、'),
    lang: str(item.language),
    genre: str(item.genre),
    sc: null,
    paid: paidParts.join('、') || null,
    remark,
    video: null
  }
}

export async function fetchTwosomeImport(
  config: TwosomeSourceConfig,
  opts: { fetcher?: FetchLike; delayMs?: number; totalTimeoutMs?: number } = {}
): Promise<ParsedImport> {
  const slug = config.slug.trim().toLowerCase()
  const nextActionId = config.nextActionId?.trim() ?? ''

  if (!isValidTwosomeSlug(slug)) {
    throw new AppError('VALIDATION_ERROR', 422, '2some slug 仅允许 1–32 位小写字母、数字或连字符', {
      field: 'slug'
    })
  }
  if (!nextActionId) {
    throw new AppError('UPSTREAM_ERROR', 502, '2some 来源缺少 nextActionId，请检查并更新来源配置')
  }

  const fetcher: FetchLike = opts.fetcher ?? ((input, init) => fetch(input, init))
  const delayMs = opts.delayMs ?? DEFAULT_DELAY_MS
  const totalTimeoutMs = opts.totalTimeoutMs ?? DEFAULT_TOTAL_TIMEOUT_MS
  const deadline = Date.now() + totalTimeoutMs

  const dedup = new Map<string, TwosomeRawItem>()
  const warnings: string[] = []
  let seq = 0

  for (let page = 1; page <= MAX_PAGES; page++) {
    const remaining = deadline - Date.now()
    if (remaining <= 0) {
      throw new AppError('UPSTREAM_ERROR', 502, '抓取 2some.ren 超时（超过 60 秒上限）')
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), Math.min(remaining, 15_000))
    let items: TwosomeRawItem[]
    try {
      const res = await fetcher(`${TWOSOME_API_BASE}/${slug}/songs`, {
        method: 'POST',
        redirect: 'manual',
        headers: {
          'Content-Type': 'text/plain;charset=UTF-8',
          'Next-Action': nextActionId
        },
        body: JSON.stringify([page, PAGE_SIZE, slug]),
        signal: controller.signal
      })

      if (res.status >= 300 && res.status < 400) {
        throw new AppError('UPSTREAM_ERROR', 502, '2some.ren 发生非预期重定向，请确认 slug 与 nextActionId 是否有效')
      }
      if (!res.ok) {
        throw new AppError(
          'UPSTREAM_ERROR',
          502,
          `2some.ren 第 ${page} 页请求失败（HTTP ${res.status}），nextActionId 可能已失效，请检查来源配置`
        )
      }

      const buf = await res.arrayBuffer()
      if (buf.byteLength > MAX_PAGE_BYTES) {
        throw new AppError('UPSTREAM_ERROR', 502, '2some.ren 单页响应体积超出上限')
      }

      items = parseTwosomeRscPage(new TextDecoder().decode(buf))
    } catch (err) {
      if (err instanceof AppError) throw err
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw new AppError('UPSTREAM_ERROR', 502, `抓取 2some.ren 第 ${page} 页超时`)
      }
      const detail = err instanceof Error ? err.message : String(err)
      throw new AppError('UPSTREAM_ERROR', 502, `请求 2some.ren 失败：${detail}`)
    } finally {
      clearTimeout(timer)
    }

    if (items.length === 0) break
    for (const it of items) {
      const key = it.id !== undefined && it.id !== null ? `id:${String(it.id)}` : `seq:${seq++}`
      dedup.set(key, it)
    }

    if (items.length < PAGE_SIZE) break
    if (page === MAX_PAGES) {
      warnings.push(`2some.ren 已达到最大抓取页数（${MAX_PAGES} 页），后续曲目未拉取`)
      break
    }

    if (delayMs > 0) {
      await new Promise(resolve => setTimeout(resolve, delayMs))
    }
  }

  const rows: RawImportSong[] = []
  for (const item of dedup.values()) {
    const mapped = mapTwosomeItem(item)
    if (mapped) rows.push(mapped)
  }

  return {
    sourceLabel: `2some.ren (${slug})`,
    rows,
    warnings
  }
}
