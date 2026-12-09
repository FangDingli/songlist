import { normalizeId } from '@songlist/shared'
import { Elysia } from 'elysia'
import { z } from 'zod'
import type { AppDeps } from '../../deps'
import { requireAdmin, requireStreamerAccess } from '../../plugins/auth'
import { extractClientIp } from '../../plugins/rate-limit'
import { publishAllStreamers, publishStreamer, unpublishStreamer } from './service'

const publishAllBodySchema = z
  .object({
    streamerIds: z.array(z.string().trim().min(1).max(32)).optional()
  })
  .optional()

export function createPublishRoutes(deps: AppDeps) {
  return new Elysia()
    .post('/streamers/:id/publish', async ({ params, request }) => {
      const ctx = requireStreamerAccess(deps, request, params.id)
      const ip = extractClientIp(request, deps.env.TRUST_PROXY)
      return publishStreamer(deps, ctx.streamer.id, ctx.account, ip)
    })
    .post('/streamers/:id/unpublish', async ({ params, request }) => {
      const ctx = requireAdmin(deps, request)
      const ip = extractClientIp(request, deps.env.TRUST_PROXY)
      return unpublishStreamer(deps, normalizeId(params.id), ctx.account, ip)
    })
    .post(
      '/publish',
      async ({ body, request, set }) => {
        const ctx = requireAdmin(deps, request)
        const ip = extractClientIp(request, deps.env.TRUST_PROXY)
        const ids = body?.streamerIds?.map(normalizeId)
        const out = await publishAllStreamers(deps, ctx.account, ip, ids)

        if (out.results.length > 0 && out.failed.length === out.results.length) {
          set.status = 500
        } else if (out.failed.length > 0) {
          set.status = 207
        }
        return out
      },
      { body: publishAllBodySchema }
    )
}
