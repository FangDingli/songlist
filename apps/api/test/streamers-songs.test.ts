import { afterEach, describe, expect, test } from 'bun:test'
import { createTestContext, seedDefaultAdmin, type TestContext } from './helpers'

let ctx: TestContext | null = null

afterEach(async () => {
  if (ctx) {
    await ctx.cleanup()
    ctx = null
  }
})

describe('P1-5 / P1-6 主播配置与歌曲 CRUD / 排序 / 标签统计', () => {
  test('主播配置 PATCH、主题色适合性重算、别名全局查重与首页排序', async () => {
    ctx = await createTestContext()
    const admin = await seedDefaultAdmin(ctx)

    await ctx.req('/api/admin/streamers', {
      method: 'POST',
      session: admin.session,
      body: { id: 'shio', uid: '200001', title: '溪璐歌单', password: 'ShioPassword!2026' }
    })
    await ctx.req('/api/admin/streamers', {
      method: 'POST',
      session: admin.session,
      body: { id: 'bing', uid: '200002', title: '鸡蛋饼歌单', password: 'BingPassword!2026' }
    })

    // 强制主题色保留原色
    const patch1 = await ctx.req('/api/streamers/shio', {
      method: 'PATCH',
      session: admin.session,
      body: {
        subtitle: '副标题',
        theme: '#f8e8d4',
        themeForced: true,
        mobileCols: 2,
        aliases: ['溪璐', 'Shiro']
      }
    })
    expect(patch1.status).toBe(200)
    const d1 = (await patch1.json()) as {
      theme: string
      themeForced: boolean
      aliases: string[]
      dataRev: number
      songsUpdatedAt: string | null
    }
    expect(d1.theme).toBe('#f8e8d4')
    expect(d1.themeForced).toBe(true)
    expect(d1.aliases).toEqual(['溪璐', 'Shiro'])
    expect(d1.dataRev).toBe(1)
    // 仅改配置不更新 songsUpdatedAt
    expect(d1.songsUpdatedAt).toBeNull()

    // 仅关闭 themeForced（未传 theme）时自动对库内主题色重算 deriveSeed
    const patch2 = await ctx.req('/api/streamers/shio', {
      method: 'PATCH',
      session: admin.session,
      body: { themeForced: false }
    })
    expect(patch2.status).toBe(200)
    const d2 = (await patch2.json()) as { theme: string; themeForced: boolean; dataRev: number }
    expect(d2.themeForced).toBe(false)
    expect(d2.theme).not.toBe('#f8e8d4')
    expect(d2.dataRev).toBe(2)

    // 别名跨主播冲突（忽略大小写）返回 409 DUPLICATE_ALIAS
    const dupAlias = await ctx.req('/api/streamers/bing', {
      method: 'PATCH',
      session: admin.session,
      body: { aliases: ['shiro'] }
    })
    expect(dupAlias.status).toBe(409)
    expect(((await dupAlias.json()) as { error: { code: string } }).error.code).toBe('DUPLICATE_ALIAS')

    // 管理员调整首页顺序：更新 display_order 并批量递增 data_rev
    const orderRes = await ctx.req('/api/admin/streamers/order', {
      method: 'PUT',
      session: admin.session,
      body: { ids: ['bing', 'shio'] }
    })
    expect(orderRes.status).toBe(204)

    const listRes = await ctx.req('/api/streamers', { session: admin.session })
    const list = (await listRes.json()) as Array<{ id: string; dataRev: number }>
    expect(list.map(s => s.id)).toEqual(['bing', 'shio'])
    expect(list[1]!.dataRev).toBe(3)
  })

  test('歌曲增删改、同名提示、软删恢复、标签拆分筛选与全量重排', async () => {
    ctx = await createTestContext()
    const admin = await seedDefaultAdmin(ctx)

    await ctx.req('/api/admin/streamers', {
      method: 'POST',
      session: admin.session,
      body: { id: 'shio', uid: '200001', title: '溪璐歌单', password: 'ShioPassword!2026' }
    })

    // 新增 3 首歌（含一首同名测试警告、一首多语种付费）
    const r1 = await ctx.req('/api/streamers/shio/songs', {
      method: 'POST',
      session: admin.session,
      body: { title: '晴天', singer: '周杰伦', lang: '国语', genre: '流行/怀旧' }
    })
    expect(r1.status).toBe(201)
    const s1 = (await r1.json()) as { song: { id: number; position: number }; warnings: unknown[] }
    expect(s1.song.position).toBe(10)
    expect(s1.warnings).toEqual([])

    const r2 = await ctx.req('/api/streamers/shio/songs', {
      method: 'POST',
      session: admin.session,
      body: { title: 'Lemon', singer: '米津玄师', lang: '日语+国语', genre: '摇滚', paid: '30SC' }
    })
    const s2 = (await r2.json()) as { song: { id: number; position: number } }
    expect(s2.song.position).toBe(20)

    // 同名歌曲：创建成功但返回 DUPLICATE_TITLE 警告
    const r3 = await ctx.req('/api/streamers/shio/songs', {
      method: 'POST',
      session: admin.session,
      body: { title: '  晴天 ', singer: '翻唱版', lang: '国语', genre: '民谣' }
    })
    expect(r3.status).toBe(201)
    const s3 = (await r3.json()) as { song: { id: number }; warnings: Array<{ code: string; songIds: number[] }> }
    expect(s3.warnings).toEqual([{ code: 'DUPLICATE_TITLE', songIds: [s1.song.id] }])

    // 标签计数接口与前端分隔符语义一致
    const tagsRes = await ctx.req('/api/streamers/shio/tags', { session: admin.session })
    const tags = (await tagsRes.json()) as {
      languages: Array<{ name: string; count: number }>
      genres: Array<{ name: string; count: number }>
      paid: { paid: number; free: number }
    }
    expect(tags.languages).toEqual([
      { name: '国语', count: 3 },
      { name: '日语', count: 1 }
    ])
    expect(tags.paid).toEqual({ paid: 1, free: 2 })

    // 列表筛选：按 tagKind=paid
    const paidListRes = await ctx.req('/api/streamers/shio/songs?tagKind=paid', { session: admin.session })
    const paidList = (await paidListRes.json()) as { items: Array<{ id: number }>; total: number }
    expect(paidList.total).toBe(1)
    expect(paidList.items[0]!.id).toBe(s2.song.id)

    // 编辑歌曲并检查 fieldProvenance=manual
    const patchRes = await ctx.req(`/api/streamers/shio/songs/${s2.song.id}`, {
      method: 'PATCH',
      session: admin.session,
      body: { remark: '高音预警', paid: null }
    })
    expect(patchRes.status).toBe(200)
    const patched = (await patchRes.json()) as {
      song: { remark: string; paid: string | null; fieldProvenance: Record<string, string> }
    }
    expect(patched.song.remark).toBe('高音预警')
    expect(patched.song.paid).toBeNull()
    expect(patched.song.fieldProvenance.remark).toBe('manual')

    // 软删第 3 首 → 列表默认不含，includeDeleted=true 可见 → 恢复
    expect(
      (await ctx.req(`/api/streamers/shio/songs/${s3.song.id}`, { method: 'DELETE', session: admin.session })).status
    ).toBe(204)

    const activeList = (await (await ctx.req('/api/streamers/shio/songs', { session: admin.session })).json()) as {
      total: number
    }
    expect(activeList.total).toBe(2)

    const withDeleted = (await (
      await ctx.req('/api/streamers/shio/songs?includeDeleted=true', { session: admin.session })
    ).json()) as { total: number }
    expect(withDeleted.total).toBe(3)

    // 重排：缺少 active 歌曲应返回 422；传入全部 active 歌曲按 10/20 写入
    const badReorder = await ctx.req('/api/streamers/shio/songs/reorder', {
      method: 'POST',
      session: admin.session,
      body: { orderedIds: [s2.song.id] }
    })
    expect(badReorder.status).toBe(422)

    const goodReorder = await ctx.req('/api/streamers/shio/songs/reorder', {
      method: 'POST',
      session: admin.session,
      body: { orderedIds: [s2.song.id, s1.song.id] }
    })
    expect(goodReorder.status).toBe(200)

    const afterReorder = (await (await ctx.req('/api/streamers/shio/songs', { session: admin.session })).json()) as {
      items: Array<{ id: number; position: number }>
    }
    expect(afterReorder.items.map(i => [i.id, i.position])).toEqual([
      [s2.song.id, 10],
      [s1.song.id, 20]
    ])

    // 恢复软删歌曲
    const restoreRes = await ctx.req(`/api/streamers/shio/songs/${s3.song.id}/restore`, {
      method: 'POST',
      session: admin.session
    })
    expect(restoreRes.status).toBe(200)
    const afterRestore = (await (await ctx.req('/api/streamers/shio/songs', { session: admin.session })).json()) as {
      total: number
    }
    expect(afterRestore.total).toBe(3)
  })

  test('同名歌曲查询接口 lookup：跨主播聚合公共信息、不泄漏私有字段、准确标记 existsInOwn', async () => {
    ctx = await createTestContext()
    const admin = await seedDefaultAdmin(ctx)

    // 开通两位主播：alpha 与 beta
    expect(
      (
        await ctx.req('/api/admin/streamers', {
          method: 'POST',
          session: admin.session,
          body: { id: 'alpha', uid: '10001', title: 'Alpha 歌单' }
        })
      ).status
    ).toBe(201)
    expect(
      (
        await ctx.req('/api/admin/streamers', {
          method: 'POST',
          session: admin.session,
          body: { id: 'beta', uid: '10002', title: 'Beta 歌单' }
        })
      ).status
    ).toBe(201)

    // alpha 录入「Lemon」（含私人 paid / video / remark）和一条信息全为「未知」的记录
    await ctx.req('/api/streamers/alpha/songs', {
      method: 'POST',
      session: admin.session,
      body: {
        title: 'Lemon',
        singer: '米津玄师',
        lang: '日语',
        genre: '日系/流行',
        paid: '50SC',
        video: 'BV1xx411c7mD',
        remark: '私人降调备注'
      }
    })
    await ctx.req('/api/streamers/alpha/songs', {
      method: 'POST',
      session: admin.session,
      body: { title: '未知测试', singer: '未知', lang: '未知', genre: '' }
    })

    // beta 查询小写 'lemon'：跨主播命中 alpha 的公共字段，existsInOwn 为 false，且不含 paid/video/remark
    const lookupRes = await ctx.req('/api/streamers/beta/songs/lookup?title=lemon', { session: admin.session })
    expect(lookupRes.status).toBe(200)
    const lookupBody = (await lookupRes.json()) as {
      existsInOwn: boolean
      items: Array<Record<string, unknown>>
    }
    expect(lookupBody.existsInOwn).toBe(false)
    expect(lookupBody.items).toEqual([
      {
        title: 'Lemon',
        singer: '米津玄师',
        lang: '日语',
        genre: '日系/流行',
        occurrences: 1
      }
    ])
    expect(lookupBody.items[0]).not.toHaveProperty('paid')
    expect(lookupBody.items[0]).not.toHaveProperty('video')
    expect(lookupBody.items[0]).not.toHaveProperty('remark')
    expect(lookupBody.items[0]).not.toHaveProperty('streamerId')

    // 仅含「未知」占位的不应作为填充建议返回
    const unknownRes = await ctx.req(`/api/streamers/beta/songs/lookup?title=${encodeURIComponent('未知测试')}`, {
      session: admin.session
    })
    const unknownBody = (await unknownRes.json()) as { existsInOwn: boolean; items: unknown[] }
    expect(unknownBody.items).toHaveLength(0)

    // alpha 自己查询 'Lemon' 时 existsInOwn 为 true
    const ownRes = await ctx.req('/api/streamers/alpha/songs/lookup?title=Lemon', { session: admin.session })
    const ownBody = (await ownRes.json()) as { existsInOwn: boolean; items: unknown[] }
    expect(ownBody.existsInOwn).toBe(true)
    expect(ownBody.items).toHaveLength(1)
  })

  test('新增歌曲支持插入位置：默认末尾、开头与指定行后', async () => {
    ctx = await createTestContext()
    const admin = await seedDefaultAdmin(ctx)

    expect(
      (
        await ctx.req('/api/admin/streamers', {
          method: 'POST',
          session: admin.session,
          body: { id: 'pos', uid: '10009', title: '位置测试歌单' }
        })
      ).status
    ).toBe(201)

    // 1) 默认末尾依次插入 A、B
    expect(
      (
        await ctx.req('/api/streamers/pos/songs', {
          method: 'POST',
          session: admin.session,
          body: { title: '曲目A' }
        })
      ).status
    ).toBe(201)
    expect(
      (
        await ctx.req('/api/streamers/pos/songs', {
          method: 'POST',
          session: admin.session,
          body: { title: '曲目B', insertPosition: 'end' }
        })
      ).status
    ).toBe(201)

    // 2) 插入开头：应为 [曲目Head, 曲目A, 曲目B]
    expect(
      (
        await ctx.req('/api/streamers/pos/songs', {
          method: 'POST',
          session: admin.session,
          body: { title: '曲目Head', insertPosition: 'start' }
        })
      ).status
    ).toBe(201)

    // 3) 插入第 2 行（曲目A）后面：应为 [曲目Head, 曲目A, 曲目Mid, 曲目B]
    expect(
      (
        await ctx.req('/api/streamers/pos/songs', {
          method: 'POST',
          session: admin.session,
          body: { title: '曲目Mid', insertPosition: 'after', insertAfterRow: 2 }
        })
      ).status
    ).toBe(201)

    // 4) 指定行号超过总数时回退到末尾：应为 [曲目Head, 曲目A, 曲目Mid, 曲目B, 曲目Tail]
    expect(
      (
        await ctx.req('/api/streamers/pos/songs', {
          method: 'POST',
          session: admin.session,
          body: { title: '曲目Tail', insertPosition: 'after', insertAfterRow: 999 }
        })
      ).status
    ).toBe(201)

    // 5) insertPosition='after' 但缺 insertAfterRow 返回 400
    expect(
      (
        await ctx.req('/api/streamers/pos/songs', {
          method: 'POST',
          session: admin.session,
          body: { title: '非法插入', insertPosition: 'after' }
        })
      ).status
    ).toBe(400)

    const listRes = await ctx.req('/api/streamers/pos/songs?all=true', { session: admin.session })
    const listBody = (await listRes.json()) as { items: Array<{ title: string; position: number }> }
    expect(listBody.items.map(s => s.title)).toEqual(['曲目Head', '曲目A', '曲目Mid', '曲目B', '曲目Tail'])
    expect(listBody.items.map(s => s.position)).toEqual([10, 20, 30, 40, 50])
  })
})
