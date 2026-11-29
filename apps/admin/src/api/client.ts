import { treaty } from '@elysiajs/eden'
import type { App } from '@songlist/api'

const baseUrl = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173'

/**
 * 端到端类型安全的 API 客户端（由 Elysia App 类型推导，不引入任何服务端运行时代码）。
 */
export const apiClient = treaty<App>(baseUrl, {
  fetch: {
    credentials: 'include',
  },
})
