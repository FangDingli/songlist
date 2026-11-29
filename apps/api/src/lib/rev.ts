import { eq, sql } from 'drizzle-orm'
import type { AppTx } from '../db/client'
import { streamers } from '../db/schema'
import { nowIso } from './time'

/**
 * 在事务内递增单主播 data_rev（影响发布产物的写操作统一调用一次）。
 * 仅歌曲内容变化时传 songsUpdatedAt，站点配置变化不改该字段。
 */
export function bumpDataRev(
  tx: AppTx,
  streamerId: string,
  opts: { songsUpdatedAt?: string } = {},
): void {
  tx.update(streamers)
    .set({
      dataRev: sql`${streamers.dataRev} + 1`,
      updatedAt: nowIso(),
      ...(opts.songsUpdatedAt ? { songsUpdatedAt: opts.songsUpdatedAt } : {}),
    })
    .where(eq(streamers.id, streamerId))
    .run()
}

/** 首页展示顺序调整属于全局清单变更，批量递增所有主播 data_rev */
export function bumpAllStreamersDataRev(tx: AppTx): void {
  tx.update(streamers)
    .set({
      dataRev: sql`${streamers.dataRev} + 1`,
      updatedAt: nowIso(),
    })
    .run()
}
