import type { BackgroundSlot } from '@songlist/shared'
import { Elysia } from 'elysia'
import type { AppDeps } from '../../deps'
import { AppError } from '../../lib/errors'
import { requireStreamerAccess } from '../../plugins/auth'
import { deleteBackground, resolveBackgroundFile, uploadBackground, type BackgroundFileVariant } from './service'

const VALID_SLOTS = new Set<string>(['both', 'desktop', 'mobile'])
const VALID_DELETE_SLOTS = new Set<string>(['all', 'desktop', 'mobile'])
const VALID_VARIANTS = new Set<string>(['desktop', 'mobile', 'desktop-original', 'mobile-original'])

export function createImageRoutes(deps: AppDeps) {
  return new Elysia({ prefix: '/streamers/:id/backgrounds' })
    .get('/file/:variant', ({ params, request }) => {
      const ctx = requireStreamerAccess(deps, request, params.id)
      if (!VALID_VARIANTS.has(params.variant)) {
        throw new AppError('VALIDATION_ERROR', 400, '不支持的背景图规格')
      }
      const { fullPath, contentType } = resolveBackgroundFile(
        deps,
        ctx.streamer.id,
        params.variant as BackgroundFileVariant
      )
      return new Response(Bun.file(fullPath), {
        headers: {
          'Content-Type': contentType,
          'Cache-Control': 'private, max-age=60'
        }
      })
    })
    .post('/', async ({ params, request, set }) => {
      const ctx = requireStreamerAccess(deps, request, params.id, { rateLimitWrite: false })

      const contentType = request.headers.get('content-type') ?? ''
      if (!contentType.toLowerCase().includes('multipart/form-data')) {
        throw new AppError('UNSUPPORTED_MEDIA_TYPE', 415, '请使用 multipart/form-data 上传图片')
      }

      const form = await request.formData()
      const file = form.get('file')
      if (!(file instanceof Blob)) {
        throw new AppError('VALIDATION_ERROR', 400, '缺少上传文件字段 file', { field: 'file' })
      }

      const rawSlot = String(form.get('slot') ?? 'both').trim()
      if (!VALID_SLOTS.has(rawSlot)) {
        throw new AppError('VALIDATION_ERROR', 400, 'slot 仅支持 desktop、mobile 或 both', { field: 'slot' })
      }

      const result = await uploadBackground(deps, ctx.streamer.id, ctx.account.id, file, rawSlot as BackgroundSlot)
      set.status = result.unchanged ? 200 : 201
      return result
    })
    .delete('/', async ({ params, query, request, set }) => {
      const ctx = requireStreamerAccess(deps, request, params.id)
      const rawSlot = typeof query?.slot === 'string' && query.slot.trim() ? query.slot.trim() : 'all'
      if (!VALID_DELETE_SLOTS.has(rawSlot)) {
        throw new AppError('VALIDATION_ERROR', 400, 'slot 仅支持 desktop、mobile 或 all', { field: 'slot' })
      }
      await deleteBackground(deps, ctx.streamer.id, rawSlot as 'all' | 'desktop' | 'mobile')
      set.status = 204
      return null
    })
}
