import { Elysia } from 'elysia'
import type { AppDeps } from '../../deps'
import { requireAuth, requireStreamerAccess } from '../../plugins/auth'
import { streamerPatchSchema } from './schemas'
import { getStreamerDetail, getStreamerPreview, getStreamerTags, listStreamers, updateStreamerConfig } from './service'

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
}
