import { Elysia } from 'elysia'
import type { AppDeps } from '../../deps'
import { requireAuth, requireStreamerAccess } from '../../plugins/auth'
import { exportStreamerSongsExcel } from '../songs/service'
import { streamerPatchSchema } from './schemas'
import {
  fetchStreamerAvatarProxy,
  getStreamerDetail,
  getStreamerPreview,
  getStreamerTags,
  listStreamers,
  updateStreamerConfig
} from './service'

export function createStreamerRoutes(deps: AppDeps) {
  return new Elysia({ prefix: '/streamers' })
    .get('/', ({ request }) => {
      const ctx = requireAuth(deps, request)
      return listStreamers(deps.db, ctx.account)
    })
    .get('/:id', ({ params, request }) => {
      const ctx = requireStreamerAccess(deps, request, params.id)
      return getStreamerDetail(deps.db, ctx.streamer.id, deps.publishTarget.publicBaseUrl())
    })
    .get('/:id/preview', ({ params, request }) => {
      const ctx = requireStreamerAccess(deps, request, params.id)
      return getStreamerPreview(deps.db, ctx.streamer.id, deps.publishTarget.publicBaseUrl())
    })
    .patch(
      '/:id',
      async ({ params, body, request }) => {
        const ctx = requireStreamerAccess(deps, request, params.id)
        return updateStreamerConfig(deps, ctx.streamer.id, body, ctx.account.role as 'user' | 'admin')
      },
      { body: streamerPatchSchema }
    )
    .get('/:id/tags', ({ params, request }) => {
      const ctx = requireStreamerAccess(deps, request, params.id)
      return getStreamerTags(deps.db, ctx.streamer.id)
    })
    .get('/:id/export.xlsx', async ({ params, request }) => {
      const ctx = requireStreamerAccess(deps, request, params.id)
      const { buffer, filename } = await exportStreamerSongsExcel(deps.db, ctx.streamer.id)
      return new Response(new Blob([new Uint8Array(buffer)]), {
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="${encodeURIComponent(filename)}"`,
          'Cache-Control': 'no-store'
        }
      })
    })
    .get('/:id/avatar-proxy', async ({ params, request }) => {
      const ctx = requireStreamerAccess(deps, request, params.id)
      const result = await fetchStreamerAvatarProxy(deps.db, ctx.streamer.id)
      if (!result) {
        return new Response(null, { status: 204, headers: { 'Cache-Control': 'private, max-age=60' } })
      }
      return new Response(new Uint8Array(result.bytes), {
        headers: {
          'Content-Type': result.contentType,
          'Cache-Control': 'private, max-age=300'
        }
      })
    })
}
