import { afterEach, describe, expect, test } from 'bun:test'
import { createTestContext, seedDefaultAdmin, type TestContext } from './helpers'

let ctx: TestContext | null = null

afterEach(async () => {
  if (ctx) {
    await ctx.cleanup()
    ctx = null
  }
})

describe('P1-17 安全与越权 (IDOR / CSRF / Origin / 限流 / 健康检查)', () => {
  test('公开接口 /api/health 返回 200 且不泄漏敏感信息；未登录访问受保护接口全部 401', async () => {
    ctx = await createTestContext()

    const health = await ctx.req('/api/health')
    expect(health.status).toBe(200)
    expect(health.headers.get('x-request-id')).toBeTruthy()
    const body = (await health.json()) as { ok: boolean; db: string }
    expect(body.ok).toBe(true)
    expect(body.db).toBe('ok')

    const protectedPaths: Array<[string, string]> = [
      ['GET', '/api/auth/me'],
      ['GET', '/api/streamers'],
      ['GET', '/api/streamers/shio'],
      ['GET', '/api/streamers/shio/songs'],
      ['POST', '/api/streamers/shio/publish'],
      ['GET', '/api/admin/accounts'],
      ['GET', '/api/admin/audit'],
    ]

    for (const [method, path] of protectedPaths) {
      const res = await ctx.req(path, { method })
      expect(res.status).toBe(401)
    }
  })

  test('IDOR：普通账号访问他人主播与管理员接口全部被拒绝 (403)', async () => {
    ctx = await createTestContext()
    const admin = await seedDefaultAdmin(ctx)

    // 创建两个主播账号并完成首登改密
    await ctx.req('/api/admin/streamers', {
      method: 'POST',
      session: admin.session,
      body: { id: 'alice', uid: '500001', title: 'Alice歌单', password: 'AliceInitPass!2026' },
    })
    await ctx.req('/api/admin/streamers', {
      method: 'POST',
      session: admin.session,
      body: { id: 'bob', uid: '500002', title: 'Bob歌单', password: 'BobInitPass!2026' },
    })

    const aliceLogin = await ctx.login('500001', 'AliceInitPass!2026')
    await ctx.req('/api/auth/password', {
      method: 'POST',
      session: aliceLogin.session,
      body: { currentPassword: 'AliceInitPass!2026', newPassword: 'AliceNewStrong!2026' },
    })

    // Alice 访问自己的主播正常
    expect((await ctx.req('/api/streamers/alice', { session: aliceLogin.session })).status).toBe(200)

    // Alice 越权访问 Bob 的所有资源接口全部 403
    const idorCases: Array<[string, string, unknown?]> = [
      ['GET', '/api/streamers/bob'],
      ['PATCH', '/api/streamers/bob', { title: '篡改' }],
      ['GET', '/api/streamers/bob/tags'],
      ['GET', '/api/streamers/bob/songs'],
      ['POST', '/api/streamers/bob/songs', { title: '塞歌' }],
      ['POST', '/api/streamers/bob/songs/reorder', { orderedIds: [1] }],
      ['GET', '/api/streamers/bob/backups'],
      ['POST', '/api/streamers/bob/backups/1/restore', { confirm: 'bob' }],
      ['POST', '/api/streamers/bob/publish'],
      ['DELETE', '/api/streamers/bob/backgrounds'],
      // 不存在的主播同样返回 403，避免枚举探测
      ['GET', '/api/streamers/nonexistent'],
      // 管理员接口全部 403
      ['POST', '/api/publish', {}],
      ['GET', '/api/admin/accounts'],
      ['GET', '/api/admin/audit'],
      ['POST', '/api/admin/streamers', { id: 'x', uid: '500099', title: 'X' }],
      ['PUT', '/api/admin/streamers/order', { ids: ['alice', 'bob'] }],
    ]

    for (const [method, path, body] of idorCases) {
      const res = await ctx.req(path, { method, session: aliceLogin.session, body })
      expect(res.status).toBe(403)
    }
  })

  test('CSRF 与 Origin 校验：缺失或伪造均返回 403', async () => {
    ctx = await createTestContext()
    const admin = await seedDefaultAdmin(ctx)

    // 写请求缺少 X-CSRF-Token → 403
    const noCsrf = await ctx.req('/api/admin/streamers', {
      method: 'POST',
      session: admin.session,
      csrfToken: null,
      body: { id: 'test1', uid: '500011', title: 'Test1' },
    })
    expect(noCsrf.status).toBe(403)

    // 写请求伪造 X-CSRF-Token → 403
    const badCsrf = await ctx.req('/api/admin/streamers', {
      method: 'POST',
      session: admin.session,
      csrfToken: 'forged-token',
      body: { id: 'test1', uid: '500011', title: 'Test1' },
    })
    expect(badCsrf.status).toBe(403)

    // 写请求 Origin 不匹配 → 403
    const badOrigin = await ctx.req('/api/admin/streamers', {
      method: 'POST',
      session: admin.session,
      origin: 'https://evil.example.com',
      body: { id: 'test1', uid: '500011', title: 'Test1' },
    })
    expect(badOrigin.status).toBe(403)

    // 登录接口 Origin 不匹配同样 403
    const loginBadOrigin = await ctx.req('/api/auth/login', {
      method: 'POST',
      origin: 'https://evil.example.com',
      body: { uid: admin.uid, password: admin.password },
    })
    expect(loginBadOrigin.status).toBe(403)
  })

  test('登录限流：1 分钟超过 5 次触发 429 RATE_LIMITED', async () => {
    ctx = await createTestContext()
    await seedDefaultAdmin(ctx)

    for (let i = 0; i < 5; i++) {
      const r = await ctx.login('600001', 'WrongPassword!1')
      expect(r.res.status).toBe(401)
    }
    const sixth = await ctx.login('600001', 'WrongPassword!1')
    expect(sixth.res.status).toBe(429)
    expect(((await sixth.res.json()) as { error: { code: string } }).error.code).toBe('RATE_LIMITED')
  })
})
