import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { Elysia } from 'elysia'
import type { AppDeps } from './deps'
import { ROOT_DIR } from './env'
import { AppError } from './lib/errors'
import { createAdminRoutes } from './modules/admin/routes'
import { createAnnouncementRoutes } from './modules/announcements/routes'
import { createAuthRoutes } from './modules/auth/routes'
import { createBackupRoutes } from './modules/backups/routes'
import { createImageRoutes } from './modules/images/routes'
import { createImportRoutes } from './modules/imports/routes'
import { createSimpleImportRoutes } from './modules/imports/simple-routes'
import { createPublishRoutes } from './modules/publish/routes'
import { createSongRoutes } from './modules/songs/routes'
import { createStreamerRoutes } from './modules/streamers/routes'
import { requireAuth } from './plugins/auth'
import { errorPlugin } from './plugins/error'
import { requestIdPlugin } from './plugins/request-id'

const APP_VERSION = '0.1.0'
const SONGLIST_TEMPLATE_PATH = join(ROOT_DIR, 'public/songlist.xlsx')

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
        uptime: Math.floor(process.uptime())
      }
    })
    .get('/templates/songlist.xlsx', ({ request }) => {
      requireAuth(deps, request)
      if (!existsSync(SONGLIST_TEMPLATE_PATH)) {
        throw new AppError('NOT_FOUND', 404, '未找到标准歌单模板文件')
      }
      return new Response(Bun.file(SONGLIST_TEMPLATE_PATH), {
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': 'attachment; filename="songlist.xlsx"',
          'Cache-Control': 'private, max-age=300'
        }
      })
    })
    .use(createAuthRoutes(deps))
    .use(createStreamerRoutes(deps))
    .use(createSongRoutes(deps))
    .use(createBackupRoutes(deps))
    .use(createPublishRoutes(deps))
    .use(createImageRoutes(deps))
    .use(createImportRoutes(deps))
    .use(createSimpleImportRoutes(deps))
    .use(createAnnouncementRoutes(deps))
    .use(createAdminRoutes(deps))
}

export type App = ReturnType<typeof createApp>
