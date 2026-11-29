import { Elysia } from 'elysia'
import type { AppDeps } from './deps'
import { AppError } from './lib/errors'
import { createAdminRoutes } from './modules/admin/routes'
import { createAuthRoutes } from './modules/auth/routes'
import { createBackupRoutes } from './modules/backups/routes'
import { createImageRoutes } from './modules/images/routes'
import { createSimpleImportRoutes } from './modules/imports/simple-routes'
import { createPublishRoutes } from './modules/publish/routes'
import { createSongRoutes } from './modules/songs/routes'
import { createStreamerRoutes } from './modules/streamers/routes'
import { errorPlugin } from './plugins/error'
import { requestIdPlugin } from './plugins/request-id'

const APP_VERSION = '0.1.0'

/**
 * 组装完整后端 API 应用实例（支持测试注入独立内存库、临时目录与限流器）。
 */
export function createApp(deps: AppDeps) {
  return new Elysia({ prefix: '/api' })
    .use(requestIdPlugin)
    .use(errorPlugin)
    .get('/health', () => {
      try {
        const stmt = deps.sqlite.prepare('SELECT 1 AS ok')
        try {
          stmt.get()
        } finally {
          stmt.finalize()
        }
      } catch {
        throw new AppError('DB_BUSY', 503, '数据库不可用')
      }

      return {
        ok: true as const,
        version: APP_VERSION,
        db: 'ok' as const,
        uptime: Math.floor(process.uptime()),
      }
    })
    .use(createAuthRoutes(deps))
    .use(createStreamerRoutes(deps))
    .use(createSongRoutes(deps))
    .use(createBackupRoutes(deps))
    .use(createPublishRoutes(deps))
    .use(createImageRoutes(deps))
    .use(createSimpleImportRoutes(deps))
    .use(createAdminRoutes(deps))
}

export type App = ReturnType<typeof createApp>
