import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  HEX_COLOR_RE,
  isValidStreamerId,
  normalizeAlias,
  normalizeHexColor,
  normalizeId,
  normalizeTitle,
  UID_RE,
  type BackgroundSlot
} from '@songlist/shared'
import { and, eq, isNull } from 'drizzle-orm'
import { accounts, songs, streamerAliases, streamers } from '../../db/schema'
import type { AppDeps } from '../../deps'
import { bumpDataRev } from '../../lib/rev'
import { nowIso, today } from '../../lib/time'
import { uploadBackground } from '../images/service'

export interface LocalBgSource {
  mobile?: string
  desktop?: string
}

export interface MigrationCandidate {
  id: string
  dirName: string
  uid: string | null
  title: string
  songCount: number
  aliasCount: number
  displayOrder: number | null
  bg: LocalBgSource | null
  dbExists: boolean
  dbUid: string | null
  status: 'ready' | 'account_missing' | 'uid_mismatch' | 'invalid_id' | 'missing_uid'
  reason?: string
}

export interface PrepareMigrationResult {
  dataLocalDir: string
  totalDirs: number
  candidates: MigrationCandidate[]
  summary: {
    ready: number
    accountMissing: number
    uidMismatch: number
    invalid: number
  }
}

export interface ApplyMigrationOptions {
  dataLocalDir: string
  publicDir: string
  onlyIds?: string[]
  skipBg?: boolean
  dryRun?: boolean
  /** 允许测试注入自定义图片下载器，避免单测访问真实外网 */
  fetcher?: (url: string) => Promise<Response>
}

export interface ApplyStreamerResult {
  id: string
  uid: string
  songCount: number
  aliasCount: number
  displayOrder: number | null
  bgMigrated: string[]
  bgWarnings: string[]
  dataRev: number
}

export interface ApplyMigrationResult {
  dryRun: boolean
  applied: ApplyStreamerResult[]
  warnings: string[]
}

const SKIP_DIRS = new Set(['example', 'unavailable'])
const EXTERNAL_FETCH_TIMEOUT_MS = 15_000

function readJsonFile<T>(filePath: string): T {
  return JSON.parse(readFileSync(filePath, 'utf8')) as T
}

function readOrderMap(dataLocalDir: string): Map<string, number> {
  const orderFile = join(dataLocalDir, 'order.json')
  if (!existsSync(orderFile)) return new Map()
  const raw = readJsonFile<unknown>(orderFile)
  if (!Array.isArray(raw)) return new Map()
  const map = new Map<string, number>()
  let seq = 10
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const id = normalizeId(item)
    if (!id || map.has(id)) continue
    map.set(id, seq)
    seq += 10
  }
  return map
}

function optStr(raw: Record<string, unknown>, key: string): string | null {
  const v = raw[key]
  if (typeof v !== 'string') return null
  const t = v.trim()
  return t ? t : null
}

function parseBgField(raw: Record<string, unknown>): LocalBgSource | null {
  const bg = raw.bg
  if (!bg || typeof bg !== 'object') return null
  const rec = bg as Record<string, unknown>
  const mobile = typeof rec.mobile === 'string' && rec.mobile.trim() ? rec.mobile.trim() : undefined
  const desktop = typeof rec.desktop === 'string' && rec.desktop.trim() ? rec.desktop.trim() : undefined
  if (!mobile && !desktop) return null
  return { ...(mobile ? { mobile } : {}), ...(desktop ? { desktop } : {}) }
}

/**
 * 阶段 2 --prepare：扫描 data-local/streamers 产出候选迁移清单，
 * 并与当前数据库中的 accounts/streamers 对照，供管理员核对建号进度。
 */
export function prepareLocalMigration(deps: AppDeps, dataLocalDir: string): PrepareMigrationResult {
  if (!existsSync(dataLocalDir)) {
    throw new Error(`找不到本地数据目录：${dataLocalDir}`)
  }

  const orderMap = readOrderMap(dataLocalDir)
  const dbRows = deps.db
    .select({
      id: streamers.id,
      uid: accounts.uid
    })
    .from(streamers)
    .innerJoin(accounts, eq(streamers.accountId, accounts.id))
    .all()
  const dbMap = new Map(dbRows.map(r => [r.id, r.uid]))

  const dirs = readdirSync(dataLocalDir, { withFileTypes: true })
    .filter(e => e.isDirectory())
    .filter(e => !SKIP_DIRS.has(e.name.toLowerCase()))
    .filter(
      e => existsSync(join(dataLocalDir, e.name, 'config.json')) && existsSync(join(dataLocalDir, e.name, 'songs.json'))
    )
    .map(e => e.name)
    .sort((a, b) => a.localeCompare(b))

  const candidates: MigrationCandidate[] = []
  let ready = 0
  let accountMissing = 0
  let uidMismatch = 0
  let invalid = 0

  for (const dirName of dirs) {
    const id = normalizeId(dirName)
    const rawConfig = readJsonFile<Record<string, unknown>>(join(dataLocalDir, dirName, 'config.json'))
    const rawSongs = readJsonFile<unknown>(join(dataLocalDir, dirName, 'songs.json'))
    const songList = Array.isArray(rawSongs)
      ? rawSongs.filter(s => s && typeof s === 'object' && String((s as Record<string, unknown>).title ?? '').trim())
      : []

    const uid = optStr(rawConfig, 'uid')
    const title = optStr(rawConfig, 'title') ?? id
    const aliases = Array.isArray(rawConfig.aliases)
      ? rawConfig.aliases.map(a => String(a ?? '').trim()).filter(Boolean)
      : []
    const bg = parseBgField(rawConfig)
    const displayOrder = orderMap.get(id) ?? null
    const dbUid = dbMap.get(id) ?? null
    const dbExists = dbUid !== null

    let status: MigrationCandidate['status'] = 'ready'
    let reason: string | undefined

    if (!isValidStreamerId(id)) {
      status = 'invalid_id'
      reason = `目录名 ${dirName} 不符合主播 id 规范`
      invalid++
    } else if (!uid || !UID_RE.test(uid)) {
      status = 'missing_uid'
      reason = 'config.json 缺少合法数字 uid'
      invalid++
    } else if (!dbExists) {
      status = 'account_missing'
      reason = '尚未在后台「新建主播」开通账号'
      accountMissing++
    } else if (dbUid !== uid) {
      status = 'uid_mismatch'
      reason = `库内 accounts.uid (${dbUid}) 与 config.json uid (${uid}) 不一致`
      uidMismatch++
    } else {
      ready++
    }

    candidates.push({
      id,
      dirName,
      uid,
      title,
      songCount: songList.length,
      aliasCount: aliases.length,
      displayOrder,
      bg,
      dbExists,
      dbUid,
      status,
      ...(reason ? { reason } : {})
    })
  }

  return {
    dataLocalDir,
    totalDirs: dirs.length,
    candidates,
    summary: { ready, accountMissing, uidMismatch, invalid }
  }
}

function guessMimeFromPath(sourcePath: string, headerType?: string | null): string {
  const cleanHeader = headerType?.split(';')[0]?.trim().toLowerCase()
  if (cleanHeader && ['image/jpeg', 'image/png', 'image/webp'].includes(cleanHeader)) {
    return cleanHeader
  }
  const lower = sourcePath.toLowerCase()
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.webp')) return 'image/webp'
  return 'image/jpeg'
}

/**
 * 加载单张旧背景图来源：
 * - 以 `/bg/` 开头的仓库内路径优先从 `public/` 读取，其次回退 `dataLocalDir` 上级目录；
 * - 以 `//` 开头的外链自动补 `https:` 后下载。
 */
async function loadBackgroundBlob(
  rawRef: string,
  opts: { publicDir: string; dataLocalDir: string; maxBytes: number; fetcher: (url: string) => Promise<Response> }
): Promise<{ blob: Blob; originLabel: string }> {
  const trimmed = rawRef.trim()
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    const rel = trimmed.replace(/^\/+/, '')
    const candidates = [join(opts.publicDir, rel), resolve(opts.dataLocalDir, '..', rel)]
    const found = candidates.find(p => existsSync(p))
    if (!found) {
      throw new Error(`本地背景图文件不存在：${trimmed}`)
    }
    const bytes = new Uint8Array(await Bun.file(found).arrayBuffer())
    if (bytes.byteLength > opts.maxBytes) {
      throw new Error(`背景图体积超过限制：${trimmed}`)
    }
    return {
      blob: new Blob([bytes], { type: guessMimeFromPath(found) }),
      originLabel: `local:${trimmed}`
    }
  }

  const normalizedUrl = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed
  if (!/^https?:\/\//i.test(normalizedUrl)) {
    throw new Error(`不支持的背景图地址：${trimmed}`)
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), EXTERNAL_FETCH_TIMEOUT_MS)
  try {
    const res = await opts.fetcher(normalizedUrl)
    if (!res.ok) {
      throw new Error(`外链背景图下载失败 (HTTP ${res.status})：${normalizedUrl}`)
    }
    const bytes = new Uint8Array(await res.arrayBuffer())
    if (bytes.byteLength === 0) {
      throw new Error(`外链背景图为空：${normalizedUrl}`)
    }
    if (bytes.byteLength > opts.maxBytes) {
      throw new Error(`外链背景图体积超过限制：${normalizedUrl}`)
    }
    return {
      blob: new Blob([bytes], { type: guessMimeFromPath(normalizedUrl, res.headers.get('content-type')) }),
      originLabel: normalizedUrl
    }
  } finally {
    clearTimeout(timer)
  }
}

async function migrateStreamerBackground(
  deps: AppDeps,
  streamerId: string,
  accountId: number,
  bg: LocalBgSource,
  opts: { publicDir: string; dataLocalDir: string; fetcher: (url: string) => Promise<Response> }
): Promise<{ migrated: string[]; warnings: string[] }> {
  const migrated: string[] = []
  const warnings: string[] = []
  const maxBytes = deps.env.MAX_IMAGE_MB * 1024 * 1024

  const tasks: Array<{ slot: BackgroundSlot; ref: string }> = []
  if (bg.desktop && bg.mobile && bg.desktop === bg.mobile) {
    tasks.push({ slot: 'both', ref: bg.desktop })
  } else {
    if (bg.desktop) tasks.push({ slot: 'desktop', ref: bg.desktop })
    if (bg.mobile) tasks.push({ slot: 'mobile', ref: bg.mobile })
  }

  for (const task of tasks) {
    try {
      const { blob, originLabel } = await loadBackgroundBlob(task.ref, {
        publicDir: opts.publicDir,
        dataLocalDir: opts.dataLocalDir,
        maxBytes,
        fetcher: opts.fetcher
      })
      await uploadBackground(deps, streamerId, accountId, blob, task.slot)
      migrated.push(`${task.slot}:${originLabel}`)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      warnings.push(`[${streamerId}] 背景图(${task.slot}) 迁移失败：${msg}`)
    }
  }

  return { migrated, warnings }
}

/**
 * 阶段 2 --apply：严格前置校验所有目标主播已由管理员建号且 UID 一致后，
 * 写入站点配置、别名、首页顺序、歌曲行，并可选执行背景图迁移（本地复制/外链下载转 WebP）。
 * 绝不自动创建真实账号；不自动发布。
 */
export async function applyLocalMigration(deps: AppDeps, opts: ApplyMigrationOptions): Promise<ApplyMigrationResult> {
  const prepared = prepareLocalMigration(deps, opts.dataLocalDir)
  const onlySet = opts.onlyIds && opts.onlyIds.length > 0 ? new Set(opts.onlyIds.map(normalizeId)) : null

  const targets = onlySet ? prepared.candidates.filter(c => onlySet.has(c.id)) : prepared.candidates
  if (onlySet) {
    const foundIds = new Set(targets.map(t => t.id))
    const missing = [...onlySet].filter(id => !foundIds.has(id))
    if (missing.length > 0) {
      throw new Error(`指定的 --only 主播在 data-local 中不存在：${missing.join(', ')}`)
    }
  }

  if (targets.length === 0) {
    throw new Error('没有可迁移的主播目录')
  }

  // 安全闸门：只要任一目标未建号或 UID 不一致，立即中止，绝不部分写入或自动建号
  const blockers = targets.filter(c => c.status !== 'ready')
  if (blockers.length > 0) {
    const detail = blockers.map(b => `  - ${b.id} (${b.status}): ${b.reason ?? '校验未通过'}`).join('\n')
    throw new Error(
      `迁移中止：以下 ${blockers.length} 位主播前置校验未通过（请先在后台核对 UID 并新建主播）：\n${detail}`
    )
  }

  const fetcher = opts.fetcher ?? (url => fetch(url, { redirect: 'follow' }))
  const applied: ApplyStreamerResult[] = []
  const warnings: string[] = []

  for (const cand of targets) {
    const rawConfig = readJsonFile<Record<string, unknown>>(join(opts.dataLocalDir, cand.dirName, 'config.json'))
    const rawSongs = readJsonFile<Array<Record<string, unknown>>>(join(opts.dataLocalDir, cand.dirName, 'songs.json'))
    const validSongs = rawSongs.filter(s => s && typeof s === 'object' && String(s.title ?? '').trim() !== '')

    const dbStreamer = deps.db
      .select({ id: streamers.id, accountId: streamers.accountId, uid: accounts.uid })
      .from(streamers)
      .innerJoin(accounts, eq(streamers.accountId, accounts.id))
      .where(eq(streamers.id, cand.id))
      .get()

    if (!dbStreamer || dbStreamer.uid !== cand.uid) {
      throw new Error(`迁移中止：主播 ${cand.id} 的账号或 UID 在执行期间发生变更`)
    }

    const aliases = Array.isArray(rawConfig.aliases)
      ? rawConfig.aliases.map(a => String(a ?? '').trim()).filter(Boolean)
      : []

    if (opts.dryRun) {
      applied.push({
        id: cand.id,
        uid: dbStreamer.uid,
        songCount: validSongs.length,
        aliasCount: aliases.length,
        displayOrder: cand.displayOrder,
        bgMigrated: [],
        bgWarnings: [],
        dataRev: 0
      })
      continue
    }

    const rawTheme = optStr(rawConfig, 'theme')
    const theme = rawTheme && HEX_COLOR_RE.test(rawTheme) ? normalizeHexColor(rawTheme) : null
    if (rawTheme && !theme) {
      warnings.push(`[${cand.id}] 非法主题色「${rawTheme}」已忽略`)
    }

    const avatarLinkTarget = rawConfig.avatarLinkTarget === 'profile' ? 'profile' : 'live'
    const now = nowIso()

    const dataRev = deps.db.transaction(tx => {
      tx.update(streamers)
        .set({
          displayOrder: cand.displayOrder,
          title: optStr(rawConfig, 'title') ?? cand.id,
          subtitle: optStr(rawConfig, 'subtitle'),
          avatar: optStr(rawConfig, 'avatar'),
          avatarManual: rawConfig.avatarManual === true ? 1 : 0,
          avatarLinkTarget,
          mobileCols: rawConfig.mobileCols === 2 ? 2 : 1,
          orderTemplate: optStr(rawConfig, 'orderTemplate'),
          emptyFieldText: optStr(rawConfig, 'emptyFieldText'),
          liveroomId: optStr(rawConfig, 'liveroomId'),
          favicon: optStr(rawConfig, 'favicon'),
          theme,
          themeForced: rawConfig.themeForced === true ? 1 : 0,
          songsUpdatedAt: optStr(rawConfig, 'songsUpdatedAt') ?? today(),
          updatedAt: now
        })
        .where(eq(streamers.id, cand.id))
        .run()

      // 重建该主播别名（保留顺序）
      tx.delete(streamerAliases).where(eq(streamerAliases.streamerId, cand.id)).run()
      const seenAlias = new Set<string>()
      for (const display of aliases) {
        const norm = normalizeAlias(display)
        if (!norm || seenAlias.has(norm)) continue
        seenAlias.add(norm)
        const conflict = tx
          .select({ streamerId: streamerAliases.streamerId })
          .from(streamerAliases)
          .where(eq(streamerAliases.aliasNorm, norm))
          .get()
        if (conflict && conflict.streamerId !== cand.id) {
          throw new Error(`迁移中止：别名「${display}」已被主播 ${conflict.streamerId} 占用`)
        }
        tx.insert(streamerAliases)
          .values({ aliasNorm: norm, aliasDisplay: display, streamerId: cand.id, createdAt: now })
          .run()
      }

      // 软删旧有效歌曲后按原数组顺序 10, 20, ... 写入迁移歌曲
      tx.update(songs)
        .set({ deletedAt: now, updatedAt: now })
        .where(and(eq(songs.streamerId, cand.id), isNull(songs.deletedAt)))
        .run()

      let pos = 10
      for (const rawSong of validSongs) {
        const title = String(rawSong.title ?? '').trim()
        const optField = (v: unknown): string | null => {
          if (v === undefined || v === null) return null
          const t = String(v).trim()
          return t ? t : null
        }
        tx.insert(songs)
          .values({
            streamerId: cand.id,
            position: pos,
            title,
            normalizedTitle: normalizeTitle(title),
            singer: typeof rawSong.singer === 'string' ? rawSong.singer : '',
            lang: typeof rawSong.lang === 'string' ? rawSong.lang : '',
            genre: typeof rawSong.genre === 'string' ? rawSong.genre : '',
            sc: optField(rawSong.sc),
            paid: optField(rawSong.paid),
            remark: optField(rawSong.remark),
            video: optField(rawSong.video),
            source: 'manual',
            fieldProvenance: '{}',
            createdAt: now,
            updatedAt: now
          })
          .run()
        pos += 10
      }

      bumpDataRev(tx, cand.id)
      return tx.select({ dataRev: streamers.dataRev }).from(streamers).where(eq(streamers.id, cand.id)).get()!.dataRev
    })

    let bgMigrated: string[] = []
    let bgWarnings: string[] = []
    if (!opts.skipBg && cand.bg) {
      const bgRes = await migrateStreamerBackground(deps, cand.id, dbStreamer.accountId, cand.bg, {
        publicDir: opts.publicDir,
        dataLocalDir: opts.dataLocalDir,
        fetcher
      })
      bgMigrated = bgRes.migrated
      bgWarnings = bgRes.warnings
      warnings.push(...bgWarnings)
    }

    const latestRev = deps.db
      .select({ dataRev: streamers.dataRev })
      .from(streamers)
      .where(eq(streamers.id, cand.id))
      .get()!.dataRev

    applied.push({
      id: cand.id,
      uid: dbStreamer.uid,
      songCount: validSongs.length,
      aliasCount: aliases.length,
      displayOrder: cand.displayOrder,
      bgMigrated,
      bgWarnings,
      dataRev: latestRev || dataRev
    })
  }

  return { dryRun: Boolean(opts.dryRun), applied, warnings }
}
