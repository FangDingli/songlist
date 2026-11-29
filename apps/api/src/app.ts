import { Elysia } from 'elysia'
import { z } from 'zod'
import { SHARED_PACKAGE_NAME } from '@songlist/shared'

const helloBodySchema = z.object({
  name: z.string().trim().min(1, '名称不能为空').max(64),
})

/** 创建 API 应用实例（供 index.ts 启动及测试注入依赖） */
export function createApp() {
  return new Elysia({ prefix: '/api' })
    .get('/health', () => ({
      ok: true as const,
      version: '0.1.0',
    }))
    .post(
      '/hello',
      ({ body }) => ({
        greeting: `你好，${body.name}`,
        shared: SHARED_PACKAGE_NAME,
      }),
      {
        body: helloBodySchema,
      },
    )
}

export type App = ReturnType<typeof createApp>
