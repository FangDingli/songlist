import { treaty } from '@elysiajs/eden'
import type { ApiErrorBody, ErrorCode } from '@songlist/shared'
import type { App } from '@songlist/api'

const WRITE_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE'])

/** 从浏览器 document.cookie 读取指定键 */
export function readCookie(name: string): string {
  if (typeof document === 'undefined') return ''
  for (const part of document.cookie.split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    if (part.slice(0, idx).trim() === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim())
      } catch {
        return part.slice(idx + 1).trim()
      }
    }
  }
  return ''
}

/** 统一前端 API 异常 */
export class ApiError extends Error {
  constructor(
    public readonly code: ErrorCode | 'NETWORK_ERROR',
    public readonly status: number,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

type AuthFailureHandler = (err: ApiError) => void
let onAuthFailure: AuthFailureHandler | null = null

/** 由路由/auth 模块注册 401 与 PASSWORD_CHANGE_REQUIRED 全局拦截回调 */
export function registerAuthFailureHandler(handler: AuthFailureHandler): void {
  onAuthFailure = handler
}

const authedFetcher = ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  const method = (init?.method ?? 'GET').toUpperCase()
  const headers = new Headers(init?.headers)
  if (WRITE_METHODS.has(method)) {
    const csrf = readCookie('songlist_csrf')
    if (csrf && !headers.has('x-csrf-token')) {
      headers.set('x-csrf-token', csrf)
    }
  }
  return fetch(input, {
    ...init,
    headers,
    credentials: 'include',
  })
}) as typeof fetch

const baseUrl = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173'

/**
 * 端到端类型安全的 Eden treaty 客户端（不引入任何服务端运行时代码）。
 */
export const eden = treaty<App>(baseUrl, {
  fetcher: authedFetcher,
})

function normalizeError(status: number, rawValue: unknown): ApiError {
  if (rawValue && typeof rawValue === 'object' && 'error' in rawValue) {
    const body = rawValue as ApiErrorBody
    if (body.error && typeof body.error.code === 'string') {
      return new ApiError(body.error.code, status, body.error.message || '请求失败', body.error.details)
    }
  }
  if (status === 409) return new ApiError('CONFLICT', 409, '操作进行中，请稍后重试')
  if (status === 429) return new ApiError('RATE_LIMITED', 429, '操作太频繁，请稍后再试')
  if (status === 401) return new ApiError('UNAUTHORIZED', 401, '未登录或会话已过期')
  return new ApiError('INTERNAL', status || 500, '请求失败，请稍后重试')
}

function handleErrorAndThrow(err: ApiError, skipGlobalRedirect = false): never {
  if (!skipGlobalRedirect && onAuthFailure) {
    if (err.status === 401 || (err.status === 403 && err.code === 'PASSWORD_CHANGE_REQUIRED')) {
      onAuthFailure(err)
    }
  }
  throw err
}

/** 统一解包 Eden treaty 响应：非 2xx 抛 ApiError 并触发 401/改密拦截 */
export async function unwrap<T>(
  promise: Promise<{ data: T; error: { status: unknown; value: unknown } | null }>,
  opts: { skipGlobalRedirect?: boolean } = {},
): Promise<Exclude<T, null>> {
  let res: { data: T; error: { status: unknown; value: unknown } | null }
  try {
    res = await promise
  } catch {
    throw new ApiError('NETWORK_ERROR', 0, '网络异常，请检查服务是否启动后重试')
  }
  if (res.error) {
    const err = normalizeError(Number(res.error.status), res.error.value)
    handleErrorAndThrow(err, opts.skipGlobalRedirect)
  }
  return res.data as Exclude<T, null>
}

/**
 * 统一 multipart/form-data 上传封装（用于背景图与 Excel 导入），
 * 自动注入 CSRF 令牌、携带 Cookie 并走同一套 ApiError 与 401 处理。
 */
export async function uploadFormData<T>(path: string, formData: FormData): Promise<T> {
  const csrf = readCookie('songlist_csrf')
  const headers = new Headers()
  if (csrf) headers.set('x-csrf-token', csrf)

  let res: Response
  try {
    res = await fetch(path, {
      method: 'POST',
      headers,
      body: formData,
      credentials: 'include',
    })
  } catch {
    throw new ApiError('NETWORK_ERROR', 0, '网络异常，请重试')
  }

  let parsed: unknown = null
  const text = await res.text()
  if (text) {
    try {
      parsed = JSON.parse(text)
    } catch {
      parsed = null
    }
  }

  if (!res.ok) {
    const err = normalizeError(res.status, parsed)
    handleErrorAndThrow(err)
  }

  return parsed as T
}
