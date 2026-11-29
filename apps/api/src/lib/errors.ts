import type { ApiErrorBody, ErrorCode } from '@songlist/shared'

/** 业务与权限统一异常，由全局错误插件统一序列化，不暴露内部堆栈 */
export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    public readonly status: number,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message)
    this.name = 'AppError'
  }
}

export function isAppError(err: unknown): err is AppError {
  return err instanceof AppError
}

export function formatErrorBody(
  code: ErrorCode,
  message: string,
  details?: unknown,
): ApiErrorBody {
  return {
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
    },
  }
}
