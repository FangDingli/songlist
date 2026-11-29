import { describe, expect, test } from 'bun:test'
import { createApp } from '../src/app'

describe('P0-4 Elysia 1.4 + Zod spike', () => {
  const app = createApp()

  test('GET /api/health 返回健康状态', async () => {
    const res = await app.handle(new Request('http://localhost/api/health'))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, version: '0.1.0' })
  })

  test('POST /api/hello 通过 Zod 校验并返回预期字段', async () => {
    const res = await app.handle(
      new Request('http://localhost/api/hello', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: '  溪璐  ' }),
      }),
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      greeting: '你好，溪璐',
      shared: '@songlist/shared',
    })
  })

  test('POST /api/hello 空名称被 Zod 拦截返回 422', async () => {
    const res = await app.handle(
      new Request('http://localhost/api/hello', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: '   ' }),
      }),
    )
    expect(res.status).toBe(422)
  })
})
