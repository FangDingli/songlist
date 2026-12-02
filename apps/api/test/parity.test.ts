import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  normalizeAlias,
  normalizeId,
  normalizeTitle,
  type ManifestEntry,
  type PublishedConfig,
  type PublishedSong
} from '@songlist/shared'
import { accounts, backgroundImages, songs, streamerAliases, streamers } from '../src/db/schema'
import { publishAllStreamers } from '../src/modules/publish/service'
import { nowIso } from '../src/lib/time'
import { createTestContext, type TestContext } from './helpers'

const REPO_ROOT = resolve(import.meta.dir, '../../..')
const EXAMPLE_DIR = join(REPO_ROOT, 'public/streamers/example')
const DEFAULT_DATA_LOCAL = join(REPO_ROOT, 'data-local/streamers')

let ctx: TestContext | null = null

afterEach(async () => {
  if (ctx) {
    await ctx.cleanup()
    ctx = null
  }
})

/** 归一化对比单条歌曲（sc 数值/字符串视为等价，空串/0/缺省视为无，忽略废弃 style 键） */
export function canonicalizeSongForParity(raw: Record<string, unknown>): PublishedSong {
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim())
  const scStr = str(raw.sc)
  const paidStr = str(raw.paid)
  const remarkStr = str(raw.remark)
  const videoStr = str(raw.video)

  return {
    title: str(raw.title),
    singer: str(raw.singer),
    lang: str(raw.lang),
    genre: str(raw.genre),
    ...(scStr && scStr !== '0' ? { sc: scStr } : {}),
    ...(paidStr ? { paid: paidStr } : {}),
    ...(remarkStr ? { remark: remarkStr } : {}),
    ...(videoStr ? { video: videoStr } : {})
  }
}

/** 归一化对比 config.json（忽略 songsUpdatedAt 与 bg 的域名/哈希路径差异，仅断言有图/无图一致） */
export function canonicalizeConfigForParity(raw: Record<string, unknown>): Record<string, unknown> {
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const aliases = Array.isArray(raw.aliases) ? raw.aliases.map(a => String(a).trim()).filter(Boolean) : []
  const bg = raw.bg && typeof raw.bg === 'object' ? (raw.bg as Record<string, unknown>) : null
  const hasBg = Boolean(bg && (str(bg.mobile) || str(bg.desktop)))
  const uid = str(raw.uid)
  const liveroomId = str(raw.liveroomId)

  return {
    title: str(raw.title),
    subtitle: str(raw.subtitle),
    avatar: str(raw.avatar),
    avatarManual: Boolean(raw.avatarManual),
    mobileCols: raw.mobileCols === 2 ? 2 : 1,
    hasBg,
    orderTemplate: str(raw.orderTemplate),
    uid,
    userProfileUrl: uid ? `https://space.bilibili.com/${uid}` : '',
    liveroomId,
    liveUrl: liveroomId ? `https://live.bilibili.com/${liveroomId}` : '',
    favicon: str(raw.favicon),
    theme: str(raw.theme).toLowerCase(),
    themeForced: Boolean(raw.themeForced),
    aliases
  }
}

/** 将源目录中的单主播 JSON 导入临时测试 DB（仅供 parity 临时库使用） */
async function importStreamerIntoTempDb(
  testCtx: TestContext,
  params: {
    id: string
    rawConfig: Record<string, unknown>
    rawSongs: Array<Record<string, unknown>>
    displayOrder: number | null
    fallbackUid: string
  }
): Promise<void> {
  const now = nowIso()
  const streamerId = normalizeId(params.id)
  const rawUid =
    typeof params.rawConfig.uid === 'string' && params.rawConfig.uid.trim()
      ? params.rawConfig.uid.trim()
      : params.fallbackUid

  const acc = testCtx.deps.db
    .insert(accounts)
    .values({
      uid: rawUid,
      role: 'user',
      passwordHash: 'test-hash-only',
      mustChangePassword: 0,
      status: 'active',
      createdAt: now,
      updatedAt: now
    })
    .returning()
    .get()

  const s = (k: string) => {
    const v = params.rawConfig[k]
    return typeof v === 'string' && v.trim() ? v.trim() : null
  }

  testCtx.deps.db
    .insert(streamers)
    .values({
      id: streamerId,
      accountId: acc.id,
      displayOrder: params.displayOrder,
      title: s('title') ?? streamerId,
      subtitle: s('subtitle'),
      avatar: s('avatar'),
      avatarManual: params.rawConfig.avatarManual === true ? 1 : 0,
      mobileCols: params.rawConfig.mobileCols === 2 ? 2 : 1,
      orderTemplate: s('orderTemplate'),
      liveroomId: s('liveroomId'),
      favicon: s('favicon'),
      theme: s('theme'),
      themeForced: params.rawConfig.themeForced === true ? 1 : 0,
      songsUpdatedAt: s('songsUpdatedAt'),
      dataRev: 1,
      publishedRev: 0,
      createdAt: now,
      updatedAt: now
    })
    .run()

  if (Array.isArray(params.rawConfig.aliases)) {
    for (const rawAlias of params.rawConfig.aliases) {
      const display = String(rawAlias).trim()
      const norm = normalizeAlias(display)
      if (!norm) continue
      testCtx.deps.db
        .insert(streamerAliases)
        .values({ aliasNorm: norm, aliasDisplay: display, streamerId, createdAt: now })
        .onConflictDoNothing()
        .run()
    }
  }

  const rawBg = params.rawConfig.bg as { mobile?: string; desktop?: string } | undefined
  if (rawBg && (rawBg.mobile || rawBg.desktop)) {
    const hash = `parity-${streamerId}`
    const mobilePath = `streamers/${streamerId}/backgrounds/optimized/${hash}-mobile.webp`
    const desktopPath = `streamers/${streamerId}/backgrounds/optimized/${hash}-desktop.webp`
    const fakeWebp = new Uint8Array([0x52, 0x49, 0x46, 0x46])
    await Bun.write(join(testCtx.deps.env.UPLOAD_DIR, mobilePath), fakeWebp)
    await Bun.write(join(testCtx.deps.env.UPLOAD_DIR, desktopPath), fakeWebp)

    testCtx.deps.db
      .insert(backgroundImages)
      .values({
        streamerId,
        originalPath: `streamers/${streamerId}/backgrounds/original/${hash}.jpg`,
        mobilePath,
        desktopPath,
        hash,
        mime: 'jpeg',
        width: 1920,
        height: 1080,
        bytes: 4,
        optimizedBytes: 8,
        status: 'active',
        createdAt: now
      })
      .run()
  }

  let pos = 10
  for (const rawSong of params.rawSongs) {
    const title = String(rawSong.title ?? '').trim()
    if (!title) continue
    const optStr = (v: unknown) => {
      if (v === undefined || v === null) return null
      const t = String(v).trim()
      return t ? t : null
    }
    testCtx.deps.db
      .insert(songs)
      .values({
        streamerId,
        position: pos,
        title,
        normalizedTitle: normalizeTitle(title),
        singer: typeof rawSong.singer === 'string' ? rawSong.singer : '',
        lang: typeof rawSong.lang === 'string' ? rawSong.lang : '',
        genre: typeof rawSong.genre === 'string' ? rawSong.genre : '',
        sc: optStr(rawSong.sc),
        paid: optStr(rawSong.paid),
        remark: optStr(rawSong.remark),
        video: optStr(rawSong.video),
        source: 'manual',
        fieldProvenance: '{}',
        createdAt: now,
        updatedAt: now
      })
      .run()
    pos += 10
  }
}

describe('P1-16 Golden Parity 比较器自测与契约验证', () => {
  test('比较器本身能准确识别字段差异并归一化等价写法', () => {
    expect(
      canonicalizeSongForParity({ title: '晴天', singer: 'A', lang: '国语', genre: '流行', sc: 30, style: 'old' })
    ).toEqual(canonicalizeSongForParity({ title: '晴天', singer: 'A', lang: '国语', genre: '流行', sc: '30' }))
    expect(canonicalizeSongForParity({ title: 'A', singer: '', lang: '', genre: '', sc: 0 })).toEqual(
      canonicalizeSongForParity({ title: 'A', singer: '', lang: '', genre: '' })
    )
    expect(canonicalizeSongForParity({ title: 'A', singer: 'X', lang: '', genre: '' })).not.toEqual(
      canonicalizeSongForParity({ title: 'A', singer: 'Y', lang: '', genre: '' })
    )
  })

  test('public/streamers/example 导入并发布后与原 JSON 逐字段一致', async () => {
    ctx = await createTestContext()
    const rawConfig = JSON.parse(readFileSync(join(EXAMPLE_DIR, 'config.json'), 'utf8')) as Record<string, unknown>
    const rawSongs = JSON.parse(readFileSync(join(EXAMPLE_DIR, 'songs.json'), 'utf8')) as Array<Record<string, unknown>>

    await importStreamerIntoTempDb(ctx, {
      id: 'example',
      rawConfig,
      rawSongs,
      displayOrder: 10,
      fallbackUid: '9990001'
    })

    const pub = await publishAllStreamers(ctx.deps, null, null)
    expect(pub.failed).toEqual([])

    const outConfig = (await Bun.file(
      join(ctx.deps.env.PUBLISH_DIR, 'streamers/example/config.json')
    ).json()) as PublishedConfig
    const outSongs = (await Bun.file(
      join(ctx.deps.env.PUBLISH_DIR, 'streamers/example/songs.json')
    ).json()) as PublishedSong[]

    const expectedConfig = canonicalizeConfigForParity({
      ...rawConfig,
      uid: rawConfig.uid || '9990001'
    })
    expect(canonicalizeConfigForParity(outConfig as unknown as Record<string, unknown>)).toEqual(expectedConfig)
    expect(outSongs).toEqual(rawSongs.map(canonicalizeSongForParity))
  })

  test('真实 data-local 全部主播导入 → 发布 → Golden Parity 逐字段对齐', async () => {
    const dataLocalDir = Bun.env.DATA_LOCAL_DIR || (existsSync(DEFAULT_DATA_LOCAL) ? DEFAULT_DATA_LOCAL : '')
    if (!dataLocalDir || !existsSync(dataLocalDir)) {
      console.log('未提供 DATA_LOCAL_DIR 且本地无 data-local/streamers，跳过真实主播全量 parity')
      return
    }

    ctx = await createTestContext()
    const orderFile = join(dataLocalDir, 'order.json')
    const orderList: string[] = existsSync(orderFile)
      ? (JSON.parse(readFileSync(orderFile, 'utf8')) as string[]).map(normalizeId)
      : []
    const orderMap = new Map(orderList.map((id, idx) => [id, (idx + 1) * 10]))

    const dirs = readdirSync(dataLocalDir, { withFileTypes: true })
      .filter(e => e.isDirectory())
      .filter(
        e =>
          existsSync(join(dataLocalDir, e.name, 'config.json')) && existsSync(join(dataLocalDir, e.name, 'songs.json'))
      )
      .map(e => e.name)
      .sort()

    expect(dirs.length).toBeGreaterThan(0)

    const sources = new Map<
      string,
      { rawConfig: Record<string, unknown>; rawSongs: Array<Record<string, unknown>>; uid: string }
    >()

    let fallbackSeq = 9900001
    for (const dirName of dirs) {
      const id = normalizeId(dirName)
      const rawConfig = JSON.parse(readFileSync(join(dataLocalDir, dirName, 'config.json'), 'utf8')) as Record<
        string,
        unknown
      >
      const rawSongs = JSON.parse(readFileSync(join(dataLocalDir, dirName, 'songs.json'), 'utf8')) as Array<
        Record<string, unknown>
      >
      const fallbackUid = String(fallbackSeq++)
      const effectiveUid =
        typeof rawConfig.uid === 'string' && rawConfig.uid.trim() ? rawConfig.uid.trim() : fallbackUid

      sources.set(id, { rawConfig, rawSongs, uid: effectiveUid })
      await importStreamerIntoTempDb(ctx, {
        id,
        rawConfig,
        rawSongs,
        displayOrder: orderMap.get(id) ?? null,
        fallbackUid
      })
    }

    const pub = await publishAllStreamers(ctx.deps, null, null)
    expect(pub.failed).toEqual([])
    expect(pub.results).toHaveLength(dirs.length)

    // 校验每个主播的 config.json 与 songs.json
    for (const [id, src] of sources.entries()) {
      const outConfig = (await Bun.file(
        join(ctx.deps.env.PUBLISH_DIR, `streamers/${id}/config.json`)
      ).json()) as PublishedConfig
      const outSongs = (await Bun.file(
        join(ctx.deps.env.PUBLISH_DIR, `streamers/${id}/songs.json`)
      ).json()) as PublishedSong[]

      expect(canonicalizeConfigForParity(outConfig as unknown as Record<string, unknown>)).toEqual(
        canonicalizeConfigForParity({ ...src.rawConfig, uid: src.uid })
      )

      const expectedSongs = src.rawSongs.filter(s => String(s.title ?? '').trim() !== '').map(canonicalizeSongForParity)
      expect(outSongs.length).toBe(expectedSongs.length)
      expect(outSongs).toEqual(expectedSongs)
    }

    // 校验 streamers.json 顺序与关键字段
    const manifest = (await Bun.file(join(ctx.deps.env.PUBLISH_DIR, 'streamers.json')).json()) as ManifestEntry[]
    const expectedOrder = [...sources.keys()].sort((a, b) => {
      const oa = orderMap.get(a)
      const ob = orderMap.get(b)
      if (oa !== undefined && ob !== undefined) return oa - ob
      if (oa !== undefined) return -1
      if (ob !== undefined) return 1
      return a.localeCompare(b)
    })
    expect(manifest.map(m => m.id)).toEqual(expectedOrder)
  })
})
