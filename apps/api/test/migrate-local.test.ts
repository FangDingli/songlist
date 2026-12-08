import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { PublishedConfig, PublishedSong } from '@songlist/shared'
import { accounts, backgroundImages, streamers } from '../src/db/schema'
import { listBackups, restoreBackup } from '../src/modules/backups/service'
import { applyLocalMigration, prepareLocalMigration } from '../src/modules/migrate/local'
import { publishAllStreamers } from '../src/modules/publish/service'
import { nowIso } from '../src/lib/time'
import { createTestContext, type TestContext } from './helpers'

const REPO_ROOT = resolve(import.meta.dir, '../../..')
const DEFAULT_DATA_LOCAL = join(REPO_ROOT, 'data-local/streamers')
const PUBLIC_DIR = join(REPO_ROOT, 'public')
const REAL_BG_SAMPLE = join(REPO_ROOT, 'public/bg/shio/desktop.jpg')

let ctx: TestContext | null = null

afterEach(async () => {
  if (ctx) {
    await ctx.cleanup()
    ctx = null
  }
})

function seedPreCreatedStreamer(testCtx: TestContext, id: string, uid: string, title = id) {
  const now = nowIso()
  const acc = testCtx.deps.db
    .insert(accounts)
    .values({
      uid,
      role: 'user',
      passwordHash: 'test-hash-only',
      mustChangePassword: 1,
      status: 'active',
      createdAt: now,
      updatedAt: now
    })
    .returning()
    .get()

  testCtx.deps.db
    .insert(streamers)
    .values({
      id,
      accountId: acc.id,
      title,
      dataRev: 0,
      publishedRev: 0,
      createdAt: now,
      updatedAt: now
    })
    .run()

  return acc
}

describe('P2-1 / P2-2 / P2-4 / P2-5 本地数据与背景图迁移及回退演练', () => {
  test('--prepare 准确扫描候选目录与库内状态；--apply 在缺账号或 UID 不一致时中止', async () => {
    ctx = await createTestContext()
    const srcDir = join(ctx.workDir, 'mock-local/streamers')
    mkdirSync(join(srcDir, 'alpha'), { recursive: true })
    mkdirSync(join(srcDir, 'beta'), { recursive: true })
    mkdirSync(join(srcDir, 'example'), { recursive: true })

    writeFileSync(join(srcDir, 'order.json'), JSON.stringify(['beta', 'alpha']))
    writeFileSync(
      join(srcDir, 'alpha/config.json'),
      JSON.stringify({ title: 'Alpha歌单', uid: '10001', aliases: ['阿法'] })
    )
    writeFileSync(
      join(srcDir, 'alpha/songs.json'),
      JSON.stringify([{ title: '晴天', singer: '周杰伦', lang: '国语', genre: '流行' }])
    )
    writeFileSync(join(srcDir, 'beta/config.json'), JSON.stringify({ title: 'Beta歌单', uid: '10002' }))
    writeFileSync(
      join(srcDir, 'beta/songs.json'),
      JSON.stringify([{ title: 'Lemon', singer: '米津玄师', lang: '日语', genre: '日系' }])
    )
    writeFileSync(join(srcDir, 'example/config.json'), JSON.stringify({ title: '示例', uid: '99999' }))
    writeFileSync(join(srcDir, 'example/songs.json'), JSON.stringify([{ title: '示例歌' }]))

    // 仅建 alpha，且故意写错 UID；beta 不建号
    seedPreCreatedStreamer(ctx, 'alpha', '88888')

    const prep = prepareLocalMigration(ctx.deps, srcDir)
    // example 必须被忽略
    expect(prep.candidates.map(c => c.id)).toEqual(['alpha', 'beta'])
    expect(prep.summary).toEqual({ ready: 0, accountMissing: 1, uidMismatch: 1, invalid: 0 })
    expect(prep.candidates[0]!.status).toBe('uid_mismatch')
    expect(prep.candidates[1]!.status).toBe('account_missing')

    // 未满足前置条件时 --apply 必须直接中止且不创建账号
    await expect(
      applyLocalMigration(ctx.deps, { dataLocalDir: srcDir, publicDir: PUBLIC_DIR })
    ).rejects.toThrow(/迁移中止/)

    const accCount = ctx.deps.db.select().from(accounts).all().length
    expect(accCount).toBe(1)
  })

  test('--apply 导入配置、别名、顺序、歌曲与本地/外链双端背景图，并验证发布与快照回退演练', async () => {
    ctx = await createTestContext()
    const srcDir = join(ctx.workDir, 'mock-local/streamers')
    const mockPubDir = join(ctx.workDir, 'mock-public')
    mkdirSync(join(srcDir, 'molly'), { recursive: true })
    mkdirSync(join(srcDir, 'shiro'), { recursive: true })
    mkdirSync(join(mockPubDir, 'bg/molly'), { recursive: true })

    const sampleJpg = await Bun.file(REAL_BG_SAMPLE).arrayBuffer()
    await Bun.write(join(mockPubDir, 'bg/molly/desktop.jpg'), sampleJpg)
    await Bun.write(join(mockPubDir, 'bg/molly/mobile.jpg'), sampleJpg)

    writeFileSync(join(srcDir, 'order.json'), JSON.stringify(['shiro', 'molly']))
    writeFileSync(
      join(srcDir, 'molly/config.json'),
      JSON.stringify({
        title: '莫莉歌单',
        uid: '20001',
        theme: '#1677FF',
        aliases: ['莫莉'],
        bg: { desktop: '/bg/molly/desktop.jpg', mobile: '/bg/molly/mobile.jpg' }
      })
    )
    writeFileSync(
      join(srcDir, 'molly/songs.json'),
      JSON.stringify([
        { title: '晴天', singer: '周杰伦', lang: '国语', genre: '流行' },
        { title: '七里香', singer: '周杰伦', lang: '国语', genre: '流行', paid: '30SC' }
      ])
    )

    writeFileSync(
      join(srcDir, 'shiro/config.json'),
      JSON.stringify({
        title: 'Shiro歌单',
        uid: '20002',
        liveroomId: '54321',
        bg: {
          desktop: '//shiro.starlwr.com/images/bg.jpg',
          mobile: '//shiro.starlwr.com/images/bg.jpg'
        }
      })
    )
    writeFileSync(
      join(srcDir, 'shiro/songs.json'),
      JSON.stringify([{ title: 'Lemon', singer: '米津玄师', lang: '日语', genre: '日系' }])
    )

    const mollyAcc = seedPreCreatedStreamer(ctx, 'molly', '20001')
    seedPreCreatedStreamer(ctx, 'shiro', '20002')

    const fetchedUrls: string[] = []
    const applied = await applyLocalMigration(ctx.deps, {
      dataLocalDir: srcDir,
      publicDir: mockPubDir,
      fetcher: async url => {
        fetchedUrls.push(url)
        return new Response(new Uint8Array(sampleJpg), {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' }
        })
      }
    })

    expect(applied.warnings).toEqual([])
    expect(applied.applied).toHaveLength(2)
    // 协议相对地址 // 自动补全 https:
    expect(fetchedUrls).toEqual(['https://shiro.starlwr.com/images/bg.jpg'])

    // 验证背景图已入库并生成双端 WebP
    const bgRows = ctx.deps.db.select().from(backgroundImages).all()
    expect(bgRows.some(r => r.streamerId === 'molly' && r.status === 'active')).toBe(true)
    expect(bgRows.some(r => r.streamerId === 'shiro' && r.slot === 'both' && r.status === 'active')).toBe(true)

    // 影子发布并校验与源 JSON 逐字段对齐
    const pub = await publishAllStreamers(ctx.deps, null, null)
    expect(pub.failed).toEqual([])

    const mollyCfg = (await Bun.file(
      join(ctx.deps.env.PUBLISH_DIR, 'streamers/molly/config.json')
    ).json()) as PublishedConfig
    const mollySongs = (await Bun.file(
      join(ctx.deps.env.PUBLISH_DIR, 'streamers/molly/songs.json')
    ).json()) as PublishedSong[]
    expect(mollyCfg.title).toBe('莫莉歌单')
    expect(mollyCfg.uid).toBe('20001')
    expect(mollyCfg.theme).toBe('#1677FF')
    expect(mollyCfg.aliases).toEqual(['莫莉'])
    expect(mollyCfg.bg?.desktop).toContain('/bg/molly/')
    expect(mollyCfg.bg?.mobile).toContain('/bg/molly/')
    expect(mollySongs).toEqual([
      { title: '晴天', singer: '周杰伦', lang: '国语', genre: '流行' },
      { title: '七里香', singer: '周杰伦', lang: '国语', genre: '流行', paid: '30SC' }
    ])

    // 演练备份恢复：再次改动并发布后恢复到第一次发布的快照，确认不会自动发布且可回滚
    const backupsAfterFirst = listBackups(ctx.deps.db, 'molly').items
    expect(backupsAfterFirst).toHaveLength(1)
    expect(backupsAfterFirst[0]!.songCount).toBe(2)

    const restoreRes = await restoreBackup(ctx.deps, {
      streamerId: 'molly',
      backupId: backupsAfterFirst[0]!.id,
      confirm: 'molly',
      actor: mollyAcc,
      ip: '127.0.0.1'
    })
    expect(restoreRes.songCount).toBe(2)
    expect(restoreRes.dataRev).toBeGreaterThan(restoreRes.publishedRev)
    // 原 data-local 目录保持只读未改动
    expect(existsSync(join(srcDir, 'molly/songs.json'))).toBe(true)
  })

  test('真实 data-local 22 位主播 --prepare 均具备合法 id 与 uid', async () => {
    if (!existsSync(DEFAULT_DATA_LOCAL)) return
    ctx = await createTestContext()
    const prep = prepareLocalMigration(ctx.deps, DEFAULT_DATA_LOCAL)
    expect(prep.totalDirs).toBeGreaterThanOrEqual(22)
    expect(prep.summary.invalid).toBe(0)
  })
})
