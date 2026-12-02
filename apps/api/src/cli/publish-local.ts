import { createDbConnection } from '../db/client'
import { env } from '../env'
import { publishAllStreamers } from '../modules/publish/service'
import { RateLimiter } from '../plugins/rate-limit'
import { LocalDirTarget } from '../publish/targets'

/**
 * 本地发布 CLI：将数据库中全部主播发布到 PUBLISH_DIR（默认 ./data-publish），不上传任何远端。
 */
if (import.meta.main) {
  const conn = createDbConnection(env.DATABASE_PATH)
  try {
    const target = new LocalDirTarget({
      publishDir: env.PUBLISH_DIR,
      publicBaseUrl: env.PUBLIC_BASE_URL
    })
    const { results, failed } = await publishAllStreamers(
      {
        db: conn.db,
        sqlite: conn.sqlite,
        env,
        publishTarget: target,
        rateLimiter: new RateLimiter()
      },
      null,
      null
    )
    console.log(
      `本地发布完成：成功 ${results.length - failed.length} 个，失败 ${failed.length} 个 → ${env.PUBLISH_DIR}`
    )
    if (failed.length > 0) {
      console.error(
        '失败主播：',
        results.filter(r => !r.ok)
      )
      process.exitCode = 1
    }
  } finally {
    conn.close()
  }
}
