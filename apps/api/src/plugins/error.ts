import { Elysia } from 'elysia'
import { formatErrorBody, isAppError } from '../lib/errors'

function extractValidationDetails(error: unknown): unknown {
  if (!error || typeof error !== 'object') return undefined
  const e = error as { all?: Array<{ path?: string; message?: string }>; message?: string }
  if (Array.isArray(e.all) && e.all.length > 0) {
    const first = e.all[0]
    const field = first?.path?.replace(/^\//, '').replace(/\//g, '.')
    return {
      ...(field ? { field } : {}),
      fields: e.all.map((item) => ({
        field: item.path?.replace(/^\//, '').replace(/\//g, '.') || '',
        message: item.message ?? '参数不合法',
      })),
    }
  }
  return undefined
}

function isSqliteBusy(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const code = (err as { code?: string }).code ?? ''
  const message = (err as { message?: string }).message ?? ''
  return code === 'SQLITE_BUSY' || message.includes('SQLITE_BUSY') || message.includes('database is locked')
}

type ErrorHttpStatus = 400 | 401 | 403 | 404 | 409 | 410 | 413 | 415 | 422 | 429 | 500 | 502 | 503

/**
 * 全局错误处理插件：统一序列化为 { error: { code, message, details? } }，
 * 严禁把堆栈或内部路径返回给前端；通过 Elysia status() 归类至非 2xx 响应，
 * 确保 Eden treaty 的 data 字段只含成功响应类型。
 */
export const errorPlugin = new Elysia({ name: 'error-plugin' }).onError(
  { as: 'global' },
  ({ code, error, status }) => {
    if (isAppError(error)) {
      return status(error.status as ErrorHttpStatus, formatErrorBody(error.code, error.message, error.details))
    }

    if (code === 'VALIDATION') {
      return status(400, formatErrorBody('VALIDATION_ERROR', '参数不合法', extractValidationDetails(error)))
    }

    if (code === 'PARSE') {
      return status(400, formatErrorBody('VALIDATION_ERROR', '请求体格式错误'))
    }

    if (code === 'NOT_FOUND') {
      return status(404, formatErrorBody('NOT_FOUND', '资源不存在'))
    }

    if (isSqliteBusy(error)) {
      return status(503, formatErrorBody('DB_BUSY', '数据库繁忙，请稍后重试'))
    }

    // 未知错误仅写服务端日志，响应不带堆栈
    console.error('[api:unhandled]', error)
    return status(500, formatErrorBody('INTERNAL', '服务器内部错误'))
  },
)
