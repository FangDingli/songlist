import { Elysia } from 'elysia'
import type { AppDeps } from '../../deps'
import { AppError } from '../../lib/errors'
import { requireStreamerAccess } from '../../plugins/auth'
import { extractClientIp } from '../../plugins/rate-limit'
import {
  importApplySchema,
  importFromSourceSchema,
  importFromUrlSchema,
  importListQuerySchema,
  importPreviewQuerySchema,
  sourceCreateSchema,
  sourcePatchSchema
} from './schemas'
import {
  applyImportBatch,
  cancelImportBatch,
  createExcelImportBatch,
  createSourceImportBatch,
  createUrlImportBatch,
  getBatchOrThrow,
  getImportBatchPreview,
  listImportBatches
} from './service'
import { createImportSource, deleteImportSource, listImportSources, updateImportSource } from './sources'

function parsePositiveId(raw: string, label: string): number {
  const id = Number(raw)
  if (!Number.isInteger(id) || id <= 0) {
    throw new AppError('VALIDATION_ERROR', 400, `${label}不合法`)
  }
  return id
}

export function createImportRoutes(deps: AppDeps) {
  return new Elysia()
    .group('/streamers/:id/sources', app =>
      app
        .get('/', ({ params, request }) => {
          const ctx = requireStreamerAccess(deps, request, params.id)
          return listImportSources(deps.db, ctx.streamer.id)
        })
        .post(
          '/',
          ({ params, body, request, set }) => {
            const ctx = requireStreamerAccess(deps, request, params.id)
            const source = createImportSource(deps.db, ctx.streamer.id, body)
            set.status = 201
            return source
          },
          { body: sourceCreateSchema }
        )
        .patch(
          '/:sourceId',
          ({ params, body, request }) => {
            const ctx = requireStreamerAccess(deps, request, params.id)
            return updateImportSource(deps.db, ctx.streamer.id, parsePositiveId(params.sourceId, '来源 ID'), body)
          },
          { body: sourcePatchSchema }
        )
        .delete('/:sourceId', ({ params, request, set }) => {
          const ctx = requireStreamerAccess(deps, request, params.id)
          deleteImportSource(deps.db, ctx.streamer.id, parsePositiveId(params.sourceId, '来源 ID'))
          set.status = 204
          return null
        })
    )
    .group('/streamers/:id/imports', app =>
      app
        .get(
          '/',
          ({ params, query, request }) => {
            const ctx = requireStreamerAccess(deps, request, params.id)
            return listImportBatches(deps.db, ctx.streamer.id, query)
          },
          { query: importListQuerySchema }
        )
        .post('/excel', async ({ params, request, set }) => {
          const ctx = requireStreamerAccess(deps, request, params.id, { rateLimitWrite: false })
          const contentType = request.headers.get('content-type') ?? ''
          if (!contentType.toLowerCase().includes('multipart/form-data')) {
            throw new AppError('UNSUPPORTED_MEDIA_TYPE', 415, '请使用 multipart/form-data 上传 Excel')
          }

          const form = await request.formData()
          const file = form.get('file')
          if (!(file instanceof Blob)) {
            throw new AppError('VALIDATION_ERROR', 400, '缺少上传文件字段 file', { field: 'file' })
          }

          const rawMode = String(form.get('mode') ?? 'append').trim()
          if (rawMode !== 'append' && rawMode !== 'replace') {
            throw new AppError('VALIDATION_ERROR', 400, 'mode 仅支持 append 或 replace', { field: 'mode' })
          }

          const filename = file instanceof File ? file.name : undefined
          const res = await createExcelImportBatch(deps, {
            streamerId: ctx.streamer.id,
            file,
            filename,
            mode: rawMode,
            actor: ctx.account
          })
          set.status = 201
          return res
        })
        .post(
          '/source',
          async ({ params, body, request, set }) => {
            const ctx = requireStreamerAccess(deps, request, params.id, { rateLimitWrite: false })
            const res = await createSourceImportBatch(deps, {
              streamerId: ctx.streamer.id,
              sourceType: body.sourceType,
              sourceId: body.sourceId,
              mode: body.mode,
              actor: ctx.account
            })
            set.status = 201
            return res
          },
          { body: importFromSourceSchema }
        )
        .post(
          '/url',
          async ({ params, body, request, set }) => {
            const ctx = requireStreamerAccess(deps, request, params.id, { rateLimitWrite: false })
            const res = await createUrlImportBatch(deps, {
              streamerId: ctx.streamer.id,
              url: body.url,
              mode: body.mode,
              nextActionId: body.nextActionId,
              actor: ctx.account
            })
            set.status = 201
            return res
          },
          { body: importFromUrlSchema }
        )
    )
    .group('/imports/:batchId', app =>
      app
        .get(
          '/',
          ({ params, query, request }) => {
            const batchId = parsePositiveId(params.batchId, '批次 ID')
            const batch = getBatchOrThrow(deps.db, batchId)
            requireStreamerAccess(deps, request, batch.streamerId)
            return getImportBatchPreview(deps.db, batchId, query)
          },
          { query: importPreviewQuerySchema }
        )
        .post(
          '/apply',
          async ({ params, body, request }) => {
            const batchId = parsePositiveId(params.batchId, '批次 ID')
            const batch = getBatchOrThrow(deps.db, batchId)
            const ctx = requireStreamerAccess(deps, request, batch.streamerId)
            const ip = extractClientIp(request, deps.env.TRUST_PROXY)
            return applyImportBatch(deps, {
              batchId,
              input: body,
              actor: ctx.account,
              ip
            })
          },
          { body: importApplySchema }
        )
        .delete('/', ({ params, request, set }) => {
          const batchId = parsePositiveId(params.batchId, '批次 ID')
          const batch = getBatchOrThrow(deps.db, batchId)
          requireStreamerAccess(deps, request, batch.streamerId)
          cancelImportBatch(deps.db, batchId)
          set.status = 204
          return null
        })
    )
}
