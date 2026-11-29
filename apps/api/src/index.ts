import { createApp } from './app'
import { createDbConnection } from './db/client'
import { env } from './env'
import { RateLimiter } from './plugins/rate-limit'
import { LocalDirTarget } from './publish/targets'

const conn = createDbConnection(env.DATABASE_PATH)
const publishTarget = new LocalDirTarget({
  publishDir: env.PUBLISH_DIR,
  publicBaseUrl: env.PUBLIC_BASE_URL,
})
const rateLimiter = new RateLimiter()

const app = createApp({
  db: conn.db,
  sqlite: conn.sqlite,
  env,
  publishTarget,
  rateLimiter,
})

app.listen({ hostname: env.HOST, port: env.PORT })
console.log(`songlist api listening on http://${env.HOST}:${env.PORT}`)

let shuttingDown = false
function shutdown() {
  if (shuttingDown) return
  shuttingDown = true
  conn.close()
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
