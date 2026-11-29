import { Elysia } from 'elysia'
import { z } from 'zod'
import type { AppDeps } from '../../deps'
import { AppError } from '../../lib/errors'
import { requireStreamerAccess } from '../../plugins/auth'
import { extractClientIp } from '../../plugins/rate-limit'
import { listBackups, restoreBackup } from './service'

const restoreSchema = z.object({
  confirm: z.string().min(1, '请输入确认口令'),
})

function parseBackupId(raw: string): number {
  const id = Number(raw)
  if (!Number.isInteger(id) || id <= 0) {
    throw new AppError('VALIDATION_ERROR', 400, '备份 ID 不合法')
  }
  return id
}

export function createBackupRoutes(deps: AppDeps) {
  return new Elysia({ prefix: '/streamers/:id/backups' })
    .get('/', ({ params, request }) => {
      const ctx = requireStreamerAccess(deps, request, params.id)
      return listBackups(deps.db, ctx.streamer.id)
    })
    .post(
      '/:backupId/restore',
      async ({ params, body, request }) => {
        const ctx = requireStreamerAccess(deps, request, params.id)
        const ip = extractClientIp(request, deps.env.TRUST_PROXY)
        return restoreBackup(deps, {
          streamerId: ctx.streamer.id,
          backupId: parseBackupId(params.backupId),
          confirm: body.confirm,
          actor: ctx.account,
          ip,
        })
      },
      { body: restoreSchema },
    )
}
