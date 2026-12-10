import { Elysia } from 'elysia'
import type { AppDeps } from '../../deps'
import { AppError } from '../../lib/errors'
import { requireAdmin, requireAuth } from '../../plugins/auth'
import { adminAnnouncementsQuerySchema, createAnnouncementBodySchema, patchAnnouncementBodySchema } from './schemas'
import {
  adminCreateAnnouncement,
  adminDeleteAnnouncement,
  adminUpdateAnnouncement,
  listAdminAnnouncements,
  listPublishedAnnouncements,
  markAllAnnouncementsRead,
  markAnnouncementRead
} from './service'

function parseAnnouncementId(raw: string): number {
  const id = Number(raw)
  if (!Number.isInteger(id) || id <= 0) {
    throw new AppError('VALIDATION_ERROR', 400, '公告 ID 不合法')
  }
  return id
}

export function createAnnouncementRoutes(deps: AppDeps) {
  return new Elysia()
    .get('/announcements', ({ request }) => {
      const ctx = requireAuth(deps, request)
      return listPublishedAnnouncements(deps, ctx.account.id)
    })
    .post('/announcements/read-all', ({ request, set }) => {
      const ctx = requireAuth(deps, request)
      markAllAnnouncementsRead(deps, ctx.account.id)
      set.status = 204
      return null
    })
    .post('/announcements/:id/read', ({ params, request, set }) => {
      const ctx = requireAuth(deps, request)
      markAnnouncementRead(deps, ctx.account.id, parseAnnouncementId(params.id))
      set.status = 204
      return null
    })
    .get(
      '/admin/announcements',
      ({ query, request }) => {
        requireAdmin(deps, request)
        return listAdminAnnouncements(deps, query)
      },
      { query: adminAnnouncementsQuerySchema }
    )
    .post(
      '/admin/announcements',
      ({ body, request, set }) => {
        const ctx = requireAdmin(deps, request)
        const created = adminCreateAnnouncement(deps, body, ctx.account)
        set.status = 201
        return created
      },
      { body: createAnnouncementBodySchema }
    )
    .patch(
      '/admin/announcements/:id',
      ({ params, body, request }) => {
        requireAdmin(deps, request)
        return adminUpdateAnnouncement(deps, parseAnnouncementId(params.id), body)
      },
      { body: patchAnnouncementBodySchema }
    )
    .delete('/admin/announcements/:id', ({ params, request, set }) => {
      requireAdmin(deps, request)
      adminDeleteAnnouncement(deps, parseAnnouncementId(params.id))
      set.status = 204
      return null
    })
}
