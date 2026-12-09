import { Elysia } from 'elysia'
import type { AppDeps } from '../../deps'
import { AppError } from '../../lib/errors'
import { requireAdmin } from '../../plugins/auth'
import { extractClientIp } from '../../plugins/rate-limit'
import {
  adminAccountsQuerySchema,
  auditQuerySchema,
  createAdminAccountBodySchema,
  createStreamerBodySchema,
  patchAccountBodySchema,
  streamersOrderBodySchema
} from './schemas'
import {
  adminCreateAdminAccount,
  adminCreateStreamer,
  adminDeleteStreamer,
  adminPatchAccount,
  adminUpdateStreamersOrder,
  listAdminAccounts,
  listAuditLogs
} from './service'

function parseAccountId(raw: string): number {
  const id = Number(raw)
  if (!Number.isInteger(id) || id <= 0) {
    throw new AppError('VALIDATION_ERROR', 400, '账号 ID 不合法')
  }
  return id
}

export function createAdminRoutes(deps: AppDeps) {
  return new Elysia({ prefix: '/admin' })
    .get(
      '/accounts',
      ({ query, request }) => {
        requireAdmin(deps, request)
        return listAdminAccounts(deps, query)
      },
      { query: adminAccountsQuerySchema }
    )
    .post(
      '/streamers',
      async ({ body, request, set }) => {
        const ctx = requireAdmin(deps, request)
        const ip = extractClientIp(request, deps.env.TRUST_PROXY)
        const result = await adminCreateStreamer(deps, body, ctx.account, ip)
        set.status = 201
        return result
      },
      { body: createStreamerBodySchema }
    )
    .delete('/streamers/:id', async ({ params, request }) => {
      const ctx = requireAdmin(deps, request)
      const ip = extractClientIp(request, deps.env.TRUST_PROXY)
      return adminDeleteStreamer(deps, params.id, ctx.account, ip)
    })
    .post(
      '/accounts',
      async ({ body, request, set }) => {
        const ctx = requireAdmin(deps, request)
        const ip = extractClientIp(request, deps.env.TRUST_PROXY)
        const result = await adminCreateAdminAccount(deps, body, ctx.account, ip)
        set.status = 201
        return result
      },
      { body: createAdminAccountBodySchema }
    )
    .patch(
      '/accounts/:id',
      async ({ params, body, request, set }) => {
        const ctx = requireAdmin(deps, request)
        const ip = extractClientIp(request, deps.env.TRUST_PROXY)
        const res = await adminPatchAccount(deps, parseAccountId(params.id), body, ctx.account, ip)
        set.status = res.status
        return res.body
      },
      { body: patchAccountBodySchema }
    )
    .put(
      '/streamers/order',
      ({ body, request, set }) => {
        requireAdmin(deps, request)
        adminUpdateStreamersOrder(deps, body)
        set.status = 204
        return null
      },
      { body: streamersOrderBodySchema }
    )
    .get(
      '/audit',
      ({ query, request }) => {
        requireAdmin(deps, request)
        return listAuditLogs(deps, query)
      },
      { query: auditQuerySchema }
    )
}
