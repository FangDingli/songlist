import { chmodSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createDbConnection } from '../db/client'
import { env } from '../env'

/**
 * 灾备 CLI：使用 SQLite VACUUM INTO 生成一致性单文件快照，避免直接 cp WAL 库文件。
 */
if (import.meta.main) {
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
  const outDir = join(env.BACKUP_DIR, 'daily')
  mkdirSync(outDir, { recursive: true })
  const destPath = join(outDir, `app-${stamp}.db`)
  const escapedDest = destPath.replace(/'/g, "''")

  const conn = createDbConnection(env.DATABASE_PATH)
  try {
    conn.sqlite.exec(`VACUUM INTO '${escapedDest}';`)
    if (process.platform !== 'win32') {
      chmodSync(destPath, 0o600)
    }
    console.log(`数据库备份完成：${destPath}`)
  } finally {
    conn.close()
  }
}
