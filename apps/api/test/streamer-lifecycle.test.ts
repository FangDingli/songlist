import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { accounts, auditLogs, songs, streamers } from '../src/db/schema'
import { createTestContext, seedDefaultAdmin, type TestContext } from './helpers'

let ctx: TestContext | null = null

afterEach(async () => {
  if (ctx) {
    await ctx.cleanup()
    ctx = null
  }
})

async function createAndSeedStreamer(
  tc: TestContext,
  adminSession: NonNullable<Awaited<ReturnType<TestContext['login']>>['session']>,
  opts: { id: string; uid: string; title: string; password: string }
) {
  const createRes = await tc.req('/api/admin/streamers', {
    method: 'POST',
    session: adminSession,
    body: {
      id: opts.id,
      uid: opts.uid,
      title: opts.title,
      password: opts.password
    }
  })
  expect(createRes.status).toBe(201)
  const created = (await createRes.json()) as {
    streamer: { id: string; title: string }
    account: { id: number; uid: string }
  }

  const addSong = await tc.req(`/api/streamers/${opts.id}/songs`, {
    method: 'POST',
    session: adminSession,
    body: { title: `${opts.id} 的测试曲目`, singer: '测试歌手', lang: '国语' }
  })
  expect(addSong.status).toBe(201)

  const pubRes = await tc.req(`/api/streamers/${opts.id}/publish`, {
    method: 'POST',
    session: adminSession
  })
  expect(pubRes.status).toBe(200)

  return created
}

describe('主播下线、禁用联动与永久删除', () => {
  test('下线主播页面：撤下静态产物与首页清单但保留库内歌单与配置，且非管理员无权调用', async () => {
    ctx = await createTestContext()
    const admin = await seedDefaultAdmin(ctx)
    expect(admin.session).not.toBeNull()

    await createAndSeedStreamer(ctx, admin.session!, {
      id: 'alpha',
      uid: '300001',
      title: 'Alpha 歌单',
      password: 'AlphaPassword!2026'
    })
    await createAndSeedStreamer(ctx, admin.session!, {
      id: 'beta',
      uid: '300002',
      title: 'Beta 歌单',
      password: 'BetaPassword!2026'
    })

    // 普通用户尝试下线或删除被拒（403）
    const userLogin = await ctx.login('300001', 'AlphaPassword!2026')
    const changePwd = await ctx.req('/api/auth/password', {
      method: 'POST',
      session: userLogin.session,
      body: { currentPassword: 'AlphaPassword!2026', newPassword: 'AlphaNewPass!2026' }
    })
    expect(changePwd.status).toBe(204)
    const userSession = userLogin.session!

    const userUnpub = await ctx.req('/api/streamers/alpha/unpublish', {
      method: 'POST',
      session: userSession
    })
    expect(userUnpub.status).toBe(403)

    const userDel = await ctx.req('/api/admin/streamers/alpha', {
      method: 'DELETE',
      session: userSession
    })
    expect(userDel.status).toBe(403)

    // 管理员执行下线
    const unpubRes = await ctx.req('/api/streamers/alpha/unpublish', {
      method: 'POST',
      session: admin.session
    })
    expect(unpubRes.status).toBe(200)
    expect(await unpubRes.json()).toEqual({
      streamerId: 'alpha',
      unpublished: true,
      alreadyUnpublished: false
    })

    // 静态目录中 alpha 已移除，streamers.json 仅保留 beta
    expect(existsSync(join(ctx.deps.env.PUBLISH_DIR, 'streamers', 'alpha'))).toBe(false)
    expect(existsSync(join(ctx.deps.env.PUBLISH_DIR, 'streamers', 'beta', 'songs.json'))).toBe(true)
    const manifest = JSON.parse(await Bun.file(join(ctx.deps.env.PUBLISH_DIR, 'streamers.json')).text()) as Array<{
      id: string
    }>
    expect(manifest.map(m => m.id)).toEqual(['beta'])

    // 数据库内 alpha 歌单与配置仍完整保留，仅 publishedRev 归零
    const row = ctx.deps.db.select().from(streamers).where(eq(streamers.id, 'alpha')).get()
    expect(row?.publishedRev).toBe(0)
    expect(row?.publishedConfigJson).toBeNull()
    const alphaSongs = ctx.deps.db.select().from(songs).where(eq(songs.streamerId, 'alpha')).all()
    expect(alphaSongs).toHaveLength(1)

    // 再次下线幂等返回 alreadyUnpublished: true
    const unpubAgain = await ctx.req('/api/streamers/alpha/unpublish', {
      method: 'POST',
      session: admin.session
    })
    expect(unpubAgain.status).toBe(200)
    expect(await unpubAgain.json()).toEqual({
      streamerId: 'alpha',
      unpublished: false,
      alreadyUnpublished: true
    })

    // 审计日志记录 account_changed (unpublish_streamer)
    const logs = ctx.deps.db.select().from(auditLogs).all()
    expect(
      logs.some(
        l => l.action === 'account_changed' && l.targetId === 'alpha' && l.detail?.includes('unpublish_streamer')
      )
    ).toBe(true)
  })

  test('禁用账号勾选同时下线，且禁用后禁止单主播发布并被「发布全部」自动跳过', async () => {
    ctx = await createTestContext()
    const admin = await seedDefaultAdmin(ctx)

    const alpha = await createAndSeedStreamer(ctx, admin.session!, {
      id: 'alpha',
      uid: '300011',
      title: 'Alpha 歌单',
      password: 'AlphaPassword!2026'
    })
    await createAndSeedStreamer(ctx, admin.session!, {
      id: 'beta',
      uid: '300012',
      title: 'Beta 歌单',
      password: 'BetaPassword!2026'
    })

    // 禁用并同步下线 alpha
    const disableRes = await ctx.req(`/api/admin/accounts/${alpha.account.id}`, {
      method: 'PATCH',
      session: admin.session,
      body: { action: 'disable', unpublish: true }
    })
    expect(disableRes.status).toBe(204)

    expect(existsSync(join(ctx.deps.env.PUBLISH_DIR, 'streamers', 'alpha'))).toBe(false)
    const manifest1 = JSON.parse(await Bun.file(join(ctx.deps.env.PUBLISH_DIR, 'streamers.json')).text()) as Array<{
      id: string
    }>
    expect(manifest1.map(m => m.id)).toEqual(['beta'])

    // 禁用状态下单独发布返回 409 ACCOUNT_DISABLED
    const singlePub = await ctx.req('/api/streamers/alpha/publish', {
      method: 'POST',
      session: admin.session
    })
    expect(singlePub.status).toBe(409)
    expect(((await singlePub.json()) as { error: { code: string } }).error.code).toBe('ACCOUNT_DISABLED')

    // 「发布全部」自动跳过禁用账号，仅发布 beta
    const pubAll = await ctx.req('/api/publish', {
      method: 'POST',
      session: admin.session,
      body: {}
    })
    expect(pubAll.status).toBe(200)
    const pubAllBody = (await pubAll.json()) as {
      results: Array<{ streamerId: string; ok: boolean }>
      failed: string[]
    }
    expect(pubAllBody.results.map(r => r.streamerId)).toEqual(['beta'])
    expect(pubAllBody.failed).toEqual([])
  })

  test('永久删除主播：撤下线上产物、清理上传目录与库内全量关联数据，并释放 ID 与 UID', async () => {
    ctx = await createTestContext()
    const admin = await seedDefaultAdmin(ctx)

    const alpha = await createAndSeedStreamer(ctx, admin.session!, {
      id: 'alpha',
      uid: '300021',
      title: 'Alpha 歌单',
      password: 'AlphaPassword!2026'
    })
    await createAndSeedStreamer(ctx, admin.session!, {
      id: 'beta',
      uid: '300022',
      title: 'Beta 歌单',
      password: 'BetaPassword!2026'
    })

    // 模拟上传目录中存在原图/优化图
    const uploadDir = join(ctx.deps.env.UPLOAD_DIR, 'streamers', 'alpha', 'backgrounds')
    await mkdir(uploadDir, { recursive: true })
    await writeFile(join(uploadDir, 'dummy.webp'), new Uint8Array([1, 2, 3]))

    // 管理员删除 alpha
    const delRes = await ctx.req('/api/admin/streamers/alpha', {
      method: 'DELETE',
      session: admin.session
    })
    expect(delRes.status).toBe(200)
    expect(await delRes.json()).toEqual({
      deleted: {
        streamerId: 'alpha',
        accountId: alpha.account.id,
        uid: '300021',
        title: 'Alpha 歌单',
        songCount: 1,
        hadPublished: true
      }
    })

    // 静态产物与上传目录均已清理，streamers.json 仅保留 beta
    expect(existsSync(join(ctx.deps.env.PUBLISH_DIR, 'streamers', 'alpha'))).toBe(false)
    expect(existsSync(join(ctx.deps.env.UPLOAD_DIR, 'streamers', 'alpha'))).toBe(false)
    const manifest = JSON.parse(await Bun.file(join(ctx.deps.env.PUBLISH_DIR, 'streamers.json')).text()) as Array<{
      id: string
    }>
    expect(manifest.map(m => m.id)).toEqual(['beta'])

    // 数据库中主播、歌曲、账号全部清除
    expect(ctx.deps.db.select().from(streamers).where(eq(streamers.id, 'alpha')).get()).toBeUndefined()
    expect(ctx.deps.db.select().from(songs).where(eq(songs.streamerId, 'alpha')).all()).toHaveLength(0)
    expect(ctx.deps.db.select().from(accounts).where(eq(accounts.id, alpha.account.id)).get()).toBeUndefined()

    // 审计日志保留记录
    const logs = ctx.deps.db.select().from(auditLogs).all()
    expect(
      logs.some(l => l.action === 'account_changed' && l.targetId === 'alpha' && l.detail?.includes('delete_streamer'))
    ).toBe(true)

    // 释放的 id 和 uid 可以重新开通
    const recreate = await ctx.req('/api/admin/streamers', {
      method: 'POST',
      session: admin.session,
      body: {
        id: 'alpha',
        uid: '300021',
        title: 'Alpha 重开歌单',
        password: 'AlphaReopen!2026'
      }
    })
    expect(recreate.status).toBe(201)
  })
})
