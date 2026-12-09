import { resolve } from 'node:path'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { env } from '../env'
import { createDbConnection, type AppDb } from './client'

/** 迁移 SQL 目录（按 import.meta.dir 定位，不受 cwd 影响） */
export const MIGRATIONS_DIR = resolve(import.meta.dir, '../../drizzle')

/** 对指定数据库实例执行 forward-only 迁移 */
export function runMigrations(db: AppDb, migrationsFolder = MIGRATIONS_DIR): void {
  const client = (db as unknown as { $client?: { exec: (sql: string) => void } }).$client
  // SQLite 事务内 PRAGMA foreign_keys=OFF 无效，涉及建新表替换旧表前需在事务外临时关闭
  client?.exec('PRAGMA foreign_keys = OFF;')
  try {
    migrate(db, { migrationsFolder })
  } finally {
    client?.exec('PRAGMA foreign_keys = ON;')
  }
}

if (import.meta.main) {
  const conn = createDbConnection(env.DATABASE_PATH)
  try {
    runMigrations(conn.db)
    console.log(`数据库迁移完成：${env.DATABASE_PATH}`)
  } finally {
    conn.close()
  }
}
