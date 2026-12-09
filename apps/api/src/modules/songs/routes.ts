import { Elysia } from 'elysia'
import type { AppDeps } from '../../deps'
import { AppError } from '../../lib/errors'
import { requireStreamerAccess } from '../../plugins/auth'
import { reorderSchema, songCreateSchema, songListQuerySchema, songLookupQuerySchema, songPatchSchema } from './schemas'
import {
  createSong,
  exportStreamerSongsExcel,
  listSongs,
  lookupSongsByTitle,
  reorderSongs,
  restoreSong,
  softDeleteSong,
  updateSong
} from './service'

function parseSongId(raw: string): number {
  const id = Number(raw)
  if (!Number.isInteger(id) || id <= 0) {
    throw new AppError('VALIDATION_ERROR', 400, '歌曲 ID 不合法')
  }
  return id
}

export function createSongRoutes(deps: AppDeps) {
  return new Elysia({ prefix: '/streamers/:id/songs' })
    .get(
      '/',
      ({ params, query, request }) => {
        const ctx = requireStreamerAccess(deps, request, params.id)
        return listSongs(deps.db, ctx.streamer.id, query)
      },
      { query: songListQuerySchema }
    )
    .get(
      '/lookup',
      ({ params, query, request }) => {
        const ctx = requireStreamerAccess(deps, request, params.id)
        return lookupSongsByTitle(deps.db, ctx.streamer.id, query.title)
      },
      { query: songLookupQuerySchema }
    )
    .get('/export', async ({ params, request }) => {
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
    .post(
      '/',
      async ({ params, body, request, set }) => {
        const ctx = requireStreamerAccess(deps, request, params.id)
        const result = await createSong(deps, ctx.streamer.id, body)
        set.status = 201
        return result
      },
      { body: songCreateSchema }
    )
    .post(
      '/reorder',
      async ({ params, body, request }) => {
        const ctx = requireStreamerAccess(deps, request, params.id)
        return reorderSongs(deps, ctx.streamer.id, body)
      },
      { body: reorderSchema }
    )
    .patch(
      '/:songId',
      async ({ params, body, request }) => {
        const ctx = requireStreamerAccess(deps, request, params.id)
        return updateSong(deps, ctx.streamer.id, parseSongId(params.songId), body)
      },
      { body: songPatchSchema }
    )
    .delete('/:songId', async ({ params, request, set }) => {
      const ctx = requireStreamerAccess(deps, request, params.id)
      await softDeleteSong(deps, ctx.streamer.id, parseSongId(params.songId))
      set.status = 204
      return null
    })
    .post('/:songId/restore', async ({ params, request }) => {
      const ctx = requireStreamerAccess(deps, request, params.id)
      const song = await restoreSong(deps, ctx.streamer.id, parseSongId(params.songId))
      return { song }
    })
}
