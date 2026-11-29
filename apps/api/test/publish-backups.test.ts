import { afterEach, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { createTestContext, seedDefaultAdmin, type TestContext } from './helpers'

let ctx: TestContext | null = null

afterEach(async () => {
  if (ctx) {
    await ctx.cleanup()
    ctx = null
  }
})

describe('P1-7 / P1-8 / P1-9 发布、未发布隔离、备份与恢复闭环', () => {
  test('空歌单禁止发布，非空发布生成产物，清 dirty，清单不泄漏他人未发布配置', async () => {
    ctx = await createTestContext()
    const admin = await seedDefaultAdmin(ctx)

    await ctx.req('/api/admin/streamers', {
      method: 'POST',
      session: admin.session,
      body: { id: 'alpha', uid: '300001', title: 'Alpha旧标题', password: 'AlphaPassword!2026' },
    })
    await ctx.req('/api/admin/streamers', {
      method: 'POST',
      session: admin.session,
      body: { id: 'beta', uid: '300002', title: 'Beta标题', password: 'BetaPassword!2026' },
    })

    // 空歌单禁止发布
    const emptyPub = await ctx.req('/api/streamers/alpha/publish', {
      method: 'POST',
      session: admin.session,
    })
    expect(emptyPub.status).toBe(422)
    expect(((await emptyPub.json()) as { error: { code: string } }).error.code).toBe('PUBLISH_BLOCKED_EMPTY')

    // 给 alpha 加歌并发布
    await ctx.req('/api/streamers/alpha/songs', {
      method: 'POST',
      session: admin.session,
      body: { title: '第一首', singer: '歌手A', lang: '国语', genre: '流行' },
    })
    const pubA = await ctx.req('/api/streamers/alpha/publish', {
      method: 'POST',
      session: admin.session,
    })
    expect(pubA.status).toBe(200)

    // 修改 alpha 标题但不发布
    await ctx.req('/api/streamers/alpha', {
      method: 'PATCH',
      session: admin.session,
      body: { title: 'Alpha未发布草稿标题' },
    })

    // 给 beta 加歌并发布
    await ctx.req('/api/streamers/beta/songs', {
      method: 'POST',
      session: admin.session,
      body: { title: 'Beta歌', singer: '歌手B', lang: '日语', genre: '摇滚' },
    })
    const pubB = await ctx.req('/api/streamers/beta/publish', {
      method: 'POST',
      session: admin.session,
    })
    expect(pubB.status).toBe(200)

    // 验证 streamers.json 中 alpha 仍是旧已发布标题，没有泄漏草稿标题
    const manifest = (await Bun.file(join(ctx.deps.env.PUBLISH_DIR, 'streamers.json')).json()) as Array<{
      id: string
      config: { title: string }
    }>
    expect(manifest.map((m) => [m.id, m.config.title])).toEqual([
      ['alpha', 'Alpha旧标题'],
      ['beta', 'Beta标题'],
    ])
  })

  test('发布前备份最多保留 2 条、hash 去重、恢复不自动发布且纯恢复后重发不淘汰历史', async () => {
    ctx = await createTestContext()
    const admin = await seedDefaultAdmin(ctx)

    await ctx.req('/api/admin/streamers', {
      method: 'POST',
      session: admin.session,
      body: { id: 'shio', uid: '300010', title: '溪璐歌单', password: 'ShioPassword!2026' },
    })

    // 版本 1：1 首歌 → 发布（产生备份 1）
    await ctx.req('/api/streamers/shio/songs', {
      method: 'POST',
      session: admin.session,
      body: { title: 'V1歌曲', singer: 'A', lang: '国语', genre: '流行' },
    })
    expect((await ctx.req('/api/streamers/shio/publish', { method: 'POST', session: admin.session })).status).toBe(200)

    // 连续重复发布（内容无变化）→ hash 去重，仍只有 1 条备份
    expect((await ctx.req('/api/streamers/shio/publish', { method: 'POST', session: admin.session })).status).toBe(200)
    const b1 = (await (await ctx.req('/api/streamers/shio/backups', { session: admin.session })).json()) as {
      items: Array<{ id: number; songCount: number }>
    }
    expect(b1.items).toHaveLength(1)
    expect(b1.items[0]!.songCount).toBe(1)

    // 版本 2：新增第 2 首歌 → 发布（产生备份 2）
    await ctx.req('/api/streamers/shio/songs', {
      method: 'POST',
      session: admin.session,
      body: { title: 'V2歌曲', singer: 'B', lang: '国语', genre: '民谣' },
    })
    expect((await ctx.req('/api/streamers/shio/publish', { method: 'POST', session: admin.session })).status).toBe(200)

    const b2 = (await (await ctx.req('/api/streamers/shio/backups', { session: admin.session })).json()) as {
      items: Array<{ id: number; songCount: number }>
    }
    expect(b2.items).toHaveLength(2)
    const v1BackupId = b2.items[1]!.id
    const v2BackupId = b2.items[0]!.id
    expect(b2.items.map((x) => x.songCount)).toEqual([2, 1])

    // 恢复到版本 1：必须传正确 confirm
    const badConfirm = await ctx.req(`/api/streamers/shio/backups/${v1BackupId}/restore`, {
      method: 'POST',
      session: admin.session,
      body: { confirm: 'wrong' },
    })
    expect(badConfirm.status).toBe(422)

    const restoreRes = await ctx.req(`/api/streamers/shio/backups/${v1BackupId}/restore`, {
      method: 'POST',
      session: admin.session,
      body: { confirm: 'shio' },
    })
    expect(restoreRes.status).toBe(200)
    const restored = (await restoreRes.json()) as { dataRev: number; publishedRev: number; songCount: number }
    expect(restored.songCount).toBe(1)
    expect(restored.dataRev).toBeGreaterThan(restored.publishedRev)

    // 恢复不自动发布：静态 songs.json 仍为版本 2 的 2 首歌
    const staticBefore = (await Bun.file(
      join(ctx.deps.env.PUBLISH_DIR, 'streamers/shio/songs.json'),
    ).json()) as Array<{ title: string }>
    expect(staticBefore).toHaveLength(2)

    // 纯恢复后直接发布：静态产物回到 1 首歌，且 hash 命中已有备份，不淘汰 V2 备份
    expect((await ctx.req('/api/streamers/shio/publish', { method: 'POST', session: admin.session })).status).toBe(200)
    const staticAfter = (await Bun.file(
      join(ctx.deps.env.PUBLISH_DIR, 'streamers/shio/songs.json'),
    ).json()) as Array<{ title: string }>
    expect(staticAfter.map((s) => s.title)).toEqual(['V1歌曲'])

    const bAfter = (await (await ctx.req('/api/streamers/shio/backups', { session: admin.session })).json()) as {
      items: Array<{ id: number }>
    }
    expect(bAfter.items.map((x) => x.id).sort()).toEqual([v1BackupId, v2BackupId].sort())

    // 发布第 3 个新版本：最多仍只保留 2 条
    await ctx.req('/api/streamers/shio/songs', {
      method: 'POST',
      session: admin.session,
      body: { title: 'V3歌曲', singer: 'C', lang: '国语', genre: '流行' },
    })
    expect((await ctx.req('/api/streamers/shio/publish', { method: 'POST', session: admin.session })).status).toBe(200)
    const b3 = (await (await ctx.req('/api/streamers/shio/backups', { session: admin.session })).json()) as {
      items: Array<{ id: number }>
    }
    expect(b3.items).toHaveLength(2)
  })

  test('管理员发布全部：部分失败返回 207，成功主播仍正常发布', async () => {
    ctx = await createTestContext()
    const admin = await seedDefaultAdmin(ctx)

    await ctx.req('/api/admin/streamers', {
      method: 'POST',
      session: admin.session,
      body: { id: 'okone', uid: '300021', title: '正常主播', password: 'OkOnePassword!2026' },
    })
    await ctx.req('/api/admin/streamers', {
      method: 'POST',
      session: admin.session,
      body: { id: 'emptyone', uid: '300022', title: '空歌单主播', password: 'EmptyPassword!2026' },
    })
    await ctx.req('/api/streamers/okone/songs', {
      method: 'POST',
      session: admin.session,
      body: { title: '好歌', singer: 'A', lang: '国语', genre: '流行' },
    })

    const res = await ctx.req('/api/publish', {
      method: 'POST',
      session: admin.session,
      body: {},
    })
    expect(res.status).toBe(207)
    const body = (await res.json()) as {
      results: Array<{ streamerId: string; ok: boolean; error?: string }>
      failed: string[]
    }
    expect(body.failed).toEqual(['emptyone'])
    expect(body.results.find((r) => r.streamerId === 'okone')?.ok).toBe(true)
    expect(body.results.find((r) => r.streamerId === 'emptyone')?.error).toBe('PUBLISH_BLOCKED_EMPTY')
  })
})
