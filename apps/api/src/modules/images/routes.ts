import { Elysia } from 'elysia'
import type { AppDeps } from '../../deps'
import { AppError } from '../../lib/errors'
import { requireStreamerAccess } from '../../plugins/auth'
import { deleteBackground, uploadBackground } from './service'

export function createImageRoutes(deps: AppDeps) {
  return new Elysia({ prefix: '/streamers/:id/backgrounds' })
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

      const result = await uploadBackground(deps, ctx.streamer.id, ctx.account.id, file)
      set.status = result.unchanged ? 200 : 201
      return result
    })
    .delete('/', async ({ params, request, set }) => {
      const ctx = requireStreamerAccess(deps, request, params.id)
      await deleteBackground(deps, ctx.streamer.id)
      set.status = 204
      return null
    })
}
