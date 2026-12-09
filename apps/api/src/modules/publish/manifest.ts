import type { ManifestEntry, PublishedConfig } from '@songlist/shared'
import { asc, sql } from 'drizzle-orm'
import type { AppDb } from '../../db/client'
import { streamers } from '../../db/schema'

/**
 * 生成首页入驻清单 streamers.json：
 * - 顺序严格由 SQL ORDER BY (display_order IS NULL), display_order, id 决定；
 * - 仅收录已发布主播（published_rev > 0）以及本次正在发布的主播；
 * - 其他主播一律读取上次发布的 published_config_json，防止未发布草稿泄漏到首页清单。
 */
export function buildManifestForPublish(
  db: AppDb,
  currentStreamerId: string,
  currentConfig: PublishedConfig
): ManifestEntry[] {
  const rows = db
    .select({
      id: streamers.id,
      publishedRev: streamers.publishedRev,
      publishedConfigJson: streamers.publishedConfigJson
    })
    .from(streamers)
    .orderBy(sql`${streamers.displayOrder} IS NULL`, asc(streamers.displayOrder), asc(streamers.id))
    .all()

  const entries: ManifestEntry[] = []
  for (const row of rows) {
    if (row.id === currentStreamerId) {
      entries.push({ id: row.id, config: currentConfig })
      continue
    }
    if (row.publishedRev > 0 && row.publishedConfigJson) {
      entries.push({
        id: row.id,
        config: JSON.parse(row.publishedConfigJson) as PublishedConfig
      })
    }
  }
  return entries
}

/**
 * 生成排除指定主播后的首页入驻清单（供主播下线或彻底删除时重写 streamers.json）。
 */
export function buildManifestExcluding(db: AppDb, excludeStreamerId: string): ManifestEntry[] {
  const rows = db
    .select({
      id: streamers.id,
      publishedRev: streamers.publishedRev,
      publishedConfigJson: streamers.publishedConfigJson
    })
    .from(streamers)
    .orderBy(sql`${streamers.displayOrder} IS NULL`, asc(streamers.displayOrder), asc(streamers.id))
    .all()

  const entries: ManifestEntry[] = []
  for (const row of rows) {
    if (row.id === excludeStreamerId) continue
    if (row.publishedRev > 0 && row.publishedConfigJson) {
      entries.push({
        id: row.id,
        config: JSON.parse(row.publishedConfigJson) as PublishedConfig
      })
    }
  }
  return entries
}
