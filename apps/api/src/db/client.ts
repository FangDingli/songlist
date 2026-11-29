import { Database } from 'bun:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { drizzle, type BunSQLiteDatabase } from 'drizzle-orm/bun-sqlite'
import { schema } from './schema'

export type AppDb = BunSQLiteDatabase<typeof schema>
export type AppTx = Parameters<Parameters<AppDb['transaction']>[0]>[0]

export interface DbConnection {
  sqlite: Database
  db: AppDb
  close: () => void
}

/**
 * 创建 SQLite 连接并应用必需 PRAGMA（WAL、外键、busy_timeout、NORMAL）。
 * 测试可传 ':memory:' 或临时文件路径以完全隔离数据库状态。
 */
export function createDbConnection(dbPath: string): DbConnection {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true })
  }

  const sqlite = new Database(dbPath, { create: true })
  sqlite.exec('PRAGMA journal_mode = WAL;')
  sqlite.exec('PRAGMA foreign_keys = ON;')
  sqlite.exec('PRAGMA busy_timeout = 5000;')
  sqlite.exec('PRAGMA synchronous = NORMAL;')

  const db = drizzle(sqlite, { schema })
  return {
    sqlite,
    db,
    close: () => {
      if (dbPath !== ':memory:') {
        // 关闭前刷出 WAL，避免 Windows 下遗留句柄或未合入事务
        try {
          sqlite.exec('PRAGMA wal_checkpoint(TRUNCATE);')
        } catch {
          /* 已关闭或只读场景忽略 */
        }
      }
      sqlite.close(false)
    },
  }
}
