import type { Database } from 'bun:sqlite'
import type { AppDb } from './db/client'
import type { Env } from './env'
import type { RateLimiter } from './plugins/rate-limit'
import type { PublishTarget } from './publish/targets'

export interface AppDeps {
  db: AppDb
  sqlite: Database
  env: Env
  publishTarget: PublishTarget
  rateLimiter: RateLimiter
}
