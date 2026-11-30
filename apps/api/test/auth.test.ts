import { afterEach, describe, expect, test } from 'bun:test'
import { createAdminAccount } from '../src/db/seed'
import { createTestContext, seedDefaultAdmin, type TestContext } from './helpers'

let ctx: TestContext | null = null

afterEach(async () => {
  if (ctx) {
    await ctx.cleanup()
    ctx = null
  }
})

describe('P1-3 / P1-4 / P1-19 鉴权、引导与管理员接口', () => {
  test('createAdminAccount 重复创建管理员无 --force 时拒绝', async () => {
    ctx = await createTestContext()
    await createAdminAccount(ctx.deps.db, { uid: '100001', password: 'AdminStrongPassword!1' })

    let caughtCode: string | undefined
    try {
      await createAdminAccount(ctx.deps.db, { uid: '100002', password: 'AdminStrongPassword!2' })
    } catch (e) {
      caughtCode = (e as { code?: string }).code
    }
    expect(caughtCode).toBe('CONFLICT')

    // 显式 force 允许追加第二个管理员
    const second = await createAdminAccount(ctx.deps.db, {
      uid: '100002',
      password: 'AdminStrongPassword!2',
      force: true,
    })
    expect(second.uid).toBe('100002')
  })

  test('管理员开通主播 → 首登强制改密 → 改密吊销其他会话 → 审计记录准确', async () => {
    ctx = await createTestContext()
    const admin = await seedDefaultAdmin(ctx)

    // 管理员开通新主播（同事务创建账号 + 主播）
    const createRes = await ctx.req('/api/admin/streamers', {
      method: 'POST',
      session: admin.session,
      body: { id: 'shio', uid: '200001', title: '溪璐的歌单' },
    })
    expect(createRes.status).toBe(201)
    const created = (await createRes.json()) as {
      streamer: { id: string; title: string }
      account: { id: number; uid: string }
      initialPassword: string
    }
    expect(created.streamer.id).toBe('shio')
    expect(created.initialPassword.length).toBe(12)

    // 重复 UID / 重复 ID 返回 409
    const dupUidRes = await ctx.req('/api/admin/streamers', {
      method: 'POST',
      session: admin.session,
      body: { id: 'other', uid: '200001', title: '其他' },
    })
    expect(dupUidRes.status).toBe(409)
    expect(((await dupUidRes.json()) as { error: { code: string } }).error.code).toBe('DUPLICATE_UID')

    // 主播首次登录建立两个会话
    const login1 = await ctx.login('200001', created.initialPassword)
    const login2 = await ctx.login('200001', created.initialPassword)
    expect(login1.res.status).toBe(200)
    expect(login1.session).not.toBeNull()
    expect(login2.session).not.toBeNull()

    // 首登未改密前：/me 允许，访问 /streamers 被 403 PASSWORD_CHANGE_REQUIRED 拦截
    const meRes = await ctx.req('/api/auth/me', { session: login1.session })
    expect(meRes.status).toBe(200)
    const blockedRes = await ctx.req('/api/streamers', { session: login1.session })
    expect(blockedRes.status).toBe(403)
    expect(((await blockedRes.json()) as { error: { code: string } }).error.code).toBe('PASSWORD_CHANGE_REQUIRED')

    // 改密成功，并吊销其他会话（login2 失效，login1 保留）
    const newPass = 'ShioStrongPass!2026'
    const changeRes = await ctx.req('/api/auth/password', {
      method: 'POST',
      session: login1.session,
      body: { currentPassword: created.initialPassword, newPassword: newPass },
    })
    expect(changeRes.status).toBe(204)

    expect((await ctx.req('/api/streamers', { session: login1.session })).status).toBe(200)
    expect((await ctx.req('/api/auth/me', { session: login2.session })).status).toBe(401)

    // 登出后会话失效
    const logoutRes = await ctx.req('/api/auth/logout', { method: 'POST', session: login1.session })
    expect(logoutRes.status).toBe(204)
    expect((await ctx.req('/api/auth/me', { session: login1.session })).status).toBe(401)

    // 审计日志仅包含预期关键事件
    const auditRes = await ctx.req('/api/admin/audit', { session: admin.session })
    expect(auditRes.status).toBe(200)
    const audit = (await auditRes.json()) as { items: Array<{ action: string }> }
    const actions = audit.items.map((i) => i.action)
    expect(actions).toContain('account_changed')
    expect(actions).toContain('password_changed')
  })

  test('登录失败记审计且不暴露 UID 是否存在；禁用账号无法登录且不能禁用最后一个管理员', async () => {
    ctx = await createTestContext()
    const admin = await seedDefaultAdmin(ctx)

    // 未知 UID 与错误密码返回完全一致的 401
    const badUid = await ctx.login('999888777', 'WrongPassword!1')
    const badPwd = await ctx.login(admin.uid, 'WrongPassword!1')
    expect(badUid.res.status).toBe(401)
    expect(badPwd.res.status).toBe(401)
    expect(await badUid.res.json()).toEqual(await badPwd.res.json())

    // 不能禁用自己（也是最后一个管理员）
    const listRes = await ctx.req('/api/admin/accounts', { session: admin.session })
    const list = (await listRes.json()) as { items: Array<{ id: number; uid: string }> }
    const adminId = list.items[0]!.id

    const disableSelf = await ctx.req(`/api/admin/accounts/${adminId}`, {
      method: 'PATCH',
      session: admin.session,
      body: { action: 'disable' },
    })
    expect(disableSelf.status).toBe(409)

    // 建普通主播后禁用该主播，确认其会话立即失效且不能再登录
    const createRes = await ctx.req('/api/admin/streamers', {
      method: 'POST',
      session: admin.session,
      body: { id: 'bing', uid: '200002', title: '鸡蛋饼歌单', password: 'BingPassword!2026' },
    })
    const created = (await createRes.json()) as { account: { id: number } }
    const bingLogin = await ctx.login('200002', 'BingPassword!2026')
    expect(bingLogin.res.status).toBe(200)

    const disableRes = await ctx.req(`/api/admin/accounts/${created.account.id}`, {
      method: 'PATCH',
      session: admin.session,
      body: { action: 'disable' },
    })
    expect(disableRes.status).toBe(204)
    expect((await ctx.req('/api/auth/me', { session: bingLogin.session })).status).toBe(401)

    const disabledLogin = await ctx.login('200002', 'BingPassword!2026')
    expect(disabledLogin.res.status).toBe(403)
    expect(((await disabledLogin.res.json()) as { error: { code: string } }).error.code).toBe('ACCOUNT_DISABLED')

    // 重置密码返回新初始密码
    const resetRes = await ctx.req(`/api/admin/accounts/${created.account.id}`, {
      method: 'PATCH',
      session: admin.session,
      body: { action: 'reset_password' },
    })
    expect(resetRes.status).toBe(200)
    expect(((await resetRes.json()) as { initialPassword: string }).initialPassword.length).toBe(12)
  })

  test('支持使用主播 ID（大小写不敏感）与管理员用户名 admin 登录', async () => {
    ctx = await createTestContext()
    const admin = await seedDefaultAdmin(ctx)

    // 管理员可用 admin / ADMIN 直接登录
    const adminLoginLower = await ctx.req('/api/auth/login', {
      method: 'POST',
      body: { identifier: 'admin', password: admin.password },
      csrfToken: null,
    })
    expect(adminLoginLower.status).toBe(200)
    expect(((await adminLoginLower.json()) as { account: { uid: string; role: string } }).account).toMatchObject({
      uid: admin.uid,
      role: 'admin',
    })

    const adminLoginUpper = await ctx.req('/api/auth/login', {
      method: 'POST',
      body: { identifier: 'ADMIN', password: admin.password },
      csrfToken: null,
    })
    expect(adminLoginUpper.status).toBe(200)

    // 新建主播后可用主播 ID（如 shio / SHIO）与 UID 登录
    const createRes = await ctx.req('/api/admin/streamers', {
      method: 'POST',
      session: admin.session,
      body: { id: 'shio', uid: '3546655741708943', title: '溪璐的歌单', password: 'ShioPass!2026' },
    })
    expect(createRes.status).toBe(201)

    const streamerById = await ctx.req('/api/auth/login', {
      method: 'POST',
      body: { identifier: 'Shio', password: 'ShioPass!2026' },
      csrfToken: null,
    })
    expect(streamerById.status).toBe(200)
    const body = (await streamerById.json()) as { account: { uid: string }; streamers: Array<{ id: string }> }
    expect(body.account.uid).toBe('3546655741708943')
    expect(body.streamers.map((s) => s.id)).toEqual(['shio'])

    const streamerByUid = await ctx.req('/api/auth/login', {
      method: 'POST',
      body: { identifier: '3546655741708943', password: 'ShioPass!2026' },
      csrfToken: null,
    })
    expect(streamerByUid.status).toBe(200)

    // 不存在的主播 ID 返回统一 401
    const unknownId = await ctx.req('/api/auth/login', {
      method: 'POST',
      body: { identifier: 'nobody-here', password: 'ShioPass!2026' },
      csrfToken: null,
    })
    expect(unknownId.status).toBe(401)
  })
})
