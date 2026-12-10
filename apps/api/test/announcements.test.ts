import { afterEach, describe, expect, test } from 'bun:test'
import { createTestContext, seedDefaultAdmin, type TestContext } from './helpers'

let ctx: TestContext | null = null

afterEach(async () => {
  if (ctx) {
    await ctx.cleanup()
    ctx = null
  }
})

describe('系统公告模块（管理员增删改发、普通用户读取与已读状态）', () => {
  test('草稿隔离、发布可见、置顶排序、单条已读与全部已读、管理员统计已读人数及权限校验', async () => {
    ctx = await createTestContext()
    const admin = await seedDefaultAdmin(ctx)

    // 开通一名普通主播账号并完成首登改密
    const createStreamer = await ctx.req('/api/admin/streamers', {
      method: 'POST',
      session: admin.session,
      body: {
        id: 'luna',
        uid: '400001',
        title: 'Luna 的歌单',
        password: 'LunaPassword!2026'
      }
    })
    expect(createStreamer.status).toBe(201)

    const userLogin = await ctx.login('400001', 'LunaPassword!2026')
    const changePwd = await ctx.req('/api/auth/password', {
      method: 'POST',
      session: userLogin.session,
      body: { currentPassword: 'LunaPassword!2026', newPassword: 'LunaNewPass!2026' }
    })
    expect(changePwd.status).toBe(204)
    const userSession = userLogin.session!

    // 普通用户禁止访问管理员公告管理接口
    expect((await ctx.req('/api/admin/announcements', { session: userSession })).status).toBe(403)
    expect(
      (
        await ctx.req('/api/admin/announcements', {
          method: 'POST',
          session: userSession,
          body: { title: '越权公告', content: '不应成功' }
        })
      ).status
    ).toBe(403)

    // 1) 管理员先建一条草稿公告
    const draftRes = await ctx.req('/api/admin/announcements', {
      method: 'POST',
      session: admin.session,
      body: {
        title: '草稿维护通知',
        content: '尚未对外发布',
        level: 'warning',
        pinned: false,
        publishNow: false
      }
    })
    expect(draftRes.status).toBe(201)
    const draft = (await draftRes.json()) as { id: number; status: string; publishedAt: string | null }
    expect(draft.status).toBe('draft')
    expect(draft.publishedAt).toBeNull()

    // 2) 管理员直接发布一条常规公告，再发布一条置顶公告
    const pub1Res = await ctx.req('/api/admin/announcements', {
      method: 'POST',
      session: admin.session,
      body: {
        title: '欢迎使用新版歌单后台',
        content: '新增了新手引导与公告中心。',
        level: 'success',
        pinned: false,
        publishNow: true
      }
    })
    expect(pub1Res.status).toBe(201)
    const pub1 = (await pub1Res.json()) as { id: number; status: string; publishedAt: string | null }
    expect(pub1.status).toBe('published')
    expect(pub1.publishedAt).not.toBeNull()

    const pub2Res = await ctx.req('/api/admin/announcements', {
      method: 'POST',
      session: admin.session,
      body: {
        title: '置顶：发版提醒',
        content: '修改歌单后请记得点发布更新。',
        level: 'warning',
        pinned: true,
        publishNow: true
      }
    })
    expect(pub2Res.status).toBe(201)
    const pub2 = (await pub2Res.json()) as { id: number }

    // 3) 普通用户查询公告：仅见已发布 2 条，且置顶排第一，草稿不可见
    const userList1 = await ctx.req('/api/announcements', { session: userSession })
    expect(userList1.status).toBe(200)
    const userPayload1 = (await userList1.json()) as {
      items: Array<{ id: number; title: string; pinned: boolean; isRead: boolean }>
      unreadCount: number
    }
    expect(userPayload1.unreadCount).toBe(2)
    expect(userPayload1.items.map(i => i.id)).toEqual([pub2.id, pub1.id])
    expect(userPayload1.items.every(i => !i.isRead)).toBe(true)

    // 尝试把草稿标为已读返回 404
    expect(
      (await ctx.req(`/api/announcements/${draft.id}/read`, { method: 'POST', session: userSession })).status
    ).toBe(404)

    // 4) 普通用户单条标为已读（幂等）
    expect((await ctx.req(`/api/announcements/${pub2.id}/read`, { method: 'POST', session: userSession })).status).toBe(
      204
    )
    expect((await ctx.req(`/api/announcements/${pub2.id}/read`, { method: 'POST', session: userSession })).status).toBe(
      204
    )

    const userPayload2 = (await (await ctx.req('/api/announcements', { session: userSession })).json()) as {
      items: Array<{ id: number; isRead: boolean }>
      unreadCount: number
    }
    expect(userPayload2.unreadCount).toBe(1)
    expect(userPayload2.items.find(i => i.id === pub2.id)?.isRead).toBe(true)
    expect(userPayload2.items.find(i => i.id === pub1.id)?.isRead).toBe(false)

    // 5) 管理员查看列表可见全部 3 条，且 pub2 已读人数为 1
    const adminList = (await (await ctx.req('/api/admin/announcements', { session: admin.session })).json()) as {
      items: Array<{ id: number; readCount: number; status: string }>
    }
    expect(adminList.items).toHaveLength(3)
    expect(adminList.items.find(i => i.id === pub2.id)?.readCount).toBe(1)

    // 6) 普通用户「全部标为已读」
    expect((await ctx.req('/api/announcements/read-all', { method: 'POST', session: userSession })).status).toBe(204)
    const userPayload3 = (await (await ctx.req('/api/announcements', { session: userSession })).json()) as {
      unreadCount: number
    }
    expect(userPayload3.unreadCount).toBe(0)

    // 7) 管理员将草稿发布后，用户立刻多出 1 条未读；撤回为草稿则重新隐藏；删除后彻底清除
    const publishDraft = await ctx.req(`/api/admin/announcements/${draft.id}`, {
      method: 'PATCH',
      session: admin.session,
      body: { status: 'published', title: '已发布的维护通知' }
    })
    expect(publishDraft.status).toBe(200)
    const userPayload4 = (await (await ctx.req('/api/announcements', { session: userSession })).json()) as {
      unreadCount: number
    }
    expect(userPayload4.unreadCount).toBe(1)

    const revertDraft = await ctx.req(`/api/admin/announcements/${draft.id}`, {
      method: 'PATCH',
      session: admin.session,
      body: { status: 'draft' }
    })
    expect(revertDraft.status).toBe(200)
    const userPayload5 = (await (await ctx.req('/api/announcements', { session: userSession })).json()) as {
      unreadCount: number
    }
    expect(userPayload5.unreadCount).toBe(0)

    expect(
      (await ctx.req(`/api/admin/announcements/${draft.id}`, { method: 'DELETE', session: admin.session })).status
    ).toBe(204)
    const adminListAfter = (await (await ctx.req('/api/admin/announcements', { session: admin.session })).json()) as {
      items: Array<{ id: number }>
    }
    expect(adminListAfter.items).toHaveLength(2)
  })
})
