import { createApp } from './app'
import { createDbConnection } from './db/client'
import { env } from './env'
import { cleanupExpiredImports } from './modules/imports/service'
import { RateLimiter } from './plugins/rate-limit'
import { LocalDirTarget } from './publish/targets'

const conn = createDbConnection(env.DATABASE_PATH)
const publishTarget = new LocalDirTarget({
  publishDir: env.PUBLISH_DIR,
  publicBaseUrl: env.PUBLIC_BASE_URL
})
const rateLimiter = new RateLimiter()

const app = createApp({
  db: conn.db,
  sqlite: conn.sqlite,
  env,
  publishTarget,
  rateLimiter
})

// 启动时及每小时清理过期的导入 staging 与超期已取消/过期批次
const runCleanup = () => {
  try {
    cleanupExpiredImports(conn.db)
  } catch (err) {
    console.error('cleanupExpiredImports error:', err)
  }
}
runCleanup()
const cleanupTimer = setInterval(runCleanup, 60 * 60 * 1000)
cleanupTimer.unref()

app.listen({ hostname: env.HOST, port: env.PORT })
console.log(`songlist api listening on http://${env.HOST}:${env.PORT}`)

let shuttingDown = false
function shutdown() {
  if (shuttingDown) return
  shuttingDown = true
  clearInterval(cleanupTimer)
  conn.close()
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
