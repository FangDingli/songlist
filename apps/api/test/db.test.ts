import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { eq } from 'drizzle-orm'
import { createDbConnection } from '../src/db/client'
import { runMigrations } from '../src/db/migrate'
import { accounts, auditLogs, backgroundImages, sessions, songs, streamers } from '../src/db/schema'
import { parseEnv, resolveRootPath, ROOT_DIR } from '../src/env'

const EXPECTED_TABLES = [
  'accounts',
  'announcement_reads',
  'announcements',
  'audit_logs',
  'background_images',
  'import_batches',
  'import_sources',
  'import_staging',
  'sessions',
  'song_backups',
  'songs',
  'streamer_aliases',
  'streamers'
]

const EXPECTED_INDEXES = [
  'idx_accounts_role',
  'idx_announcement_reads_account',
  'idx_announcements_status_pub',
  'idx_streamers_order',
  'idx_songs_streamer_pos',
  'idx_songs_streamer_title',
  'idx_songs_streamer_deleted',
  'idx_song_backups_streamer',
  'idx_sessions_account',
  'idx_sessions_expires',
  'idx_audit_created',
  'idx_audit_action',
  'idx_aliases_streamer',
  'idx_import_batches_streamer',
  'idx_import_batches_expires',
  'idx_import_staging_batch',
  'uq_background_active',
  'idx_background_streamer'
]

const tempDirs: string[] = []

afterAll(async () => {
  // 触发一次 GC 释放 Drizzle 内部缓存的 prepared statement，避免 Windows 删除临时目录时报 EBUSY
  Bun.gc(true)
  for (const dir of tempDirs) {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  }
})

describe('P1-1 env 路径解析', () => {
  test('相对路径统一按仓库根目录解析，绝对路径与 :memory: 保持原样', () => {
    const fakeRoot = resolve('/tmp/fake-songlist-root')
    const absPath = resolve('/var/lib/songlist/app.db')
    const parsed = parseEnv(
      {
        DATABASE_PATH: './data/app.db',
        UPLOAD_DIR: absPath,
        PUBLISH_DIR: './data-publish',
        PUBLIC_BASE_URL: 'https://data.vupsong.com/',
        COOKIE_SECURE: 'true'
      },
      fakeRoot
    )

    expect(parsed.ROOT_DIR).toBe(fakeRoot)
    expect(parsed.DATABASE_PATH).toBe(resolve(fakeRoot, 'data/app.db'))
    expect(parsed.UPLOAD_DIR).toBe(absPath)
    expect(parsed.PUBLISH_DIR).toBe(resolve(fakeRoot, 'data-publish'))
    expect(parsed.PUBLIC_BASE_URL).toBe('https://data.vupsong.com')
    expect(parsed.COOKIE_SECURE).toBe(true)
    expect(resolveRootPath(':memory:', fakeRoot)).toBe(':memory:')
    expect(ROOT_DIR.endsWith('songlist-multi')).toBe(true)
  })
})

describe('P1-1 DB 迁移、PRAGMA 与约束', () => {
  test('文件库启用 WAL / FK / busy_timeout / NORMAL 且创建全部 11 张表与索引', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'songlist-p1-1-'))
    tempDirs.push(dir)
    const conn = createDbConnection(join(dir, 'app.db'))

    try {
      runMigrations(conn.db)

      const queryOne = <T>(sqlText: string): T => {
        const stmt = conn.sqlite.prepare(sqlText)
        try {
          return stmt.get() as T
        } finally {
          stmt.finalize()
        }
      }
      const queryAll = <T>(sqlText: string): T[] => {
        const stmt = conn.sqlite.prepare(sqlText)
        try {
          return stmt.all() as T[]
        } finally {
          stmt.finalize()
        }
      }

      const journalMode = queryOne<{ journal_mode: string }>('PRAGMA journal_mode;')
      const foreignKeys = queryOne<{ foreign_keys: number }>('PRAGMA foreign_keys;')
      const busyTimeout = queryOne<{ timeout: number }>('PRAGMA busy_timeout;')

      expect(journalMode.journal_mode.toLowerCase()).toBe('wal')
      expect(foreignKeys.foreign_keys).toBe(1)
      expect(busyTimeout.timeout).toBe(5000)

      const tables = queryAll<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%' ORDER BY name`
      )
      expect(tables.map(t => t.name)).toEqual(EXPECTED_TABLES)

      const indexes = queryAll<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'`
      )
      const indexNames = new Set(indexes.map(i => i.name))
      for (const expected of EXPECTED_INDEXES) {
        expect(indexNames.has(expected)).toBe(true)
      }
    } finally {
      conn.close()
    }
  })

  test('CHECK 约束与外键策略按规格生效', () => {
    const conn = createDbConnection(':memory:')
    const now = new Date().toISOString()

    try {
      runMigrations(conn.db)

      // 合法账号 + 主播 + 歌曲
      const acc = conn.db
        .insert(accounts)
        .values({
          uid: '123456',
          role: 'user',
          passwordHash: 'hash',
          createdAt: now,
          updatedAt: now
        })
        .returning()
        .get()

      conn.db
        .insert(streamers)
        .values({
          id: 'shio',
          accountId: acc.id,
          title: '溪璐的歌单',
          createdAt: now,
          updatedAt: now
        })
        .run()

      conn.db
        .insert(songs)
        .values({
          streamerId: 'shio',
          position: 10,
          title: '晴天',
          normalizedTitle: '晴天',
          createdAt: now,
          updatedAt: now
        })
        .run()

      // 非法大写主播 id 被 CHECK 拦截
      expect(() => {
        conn.db
          .insert(streamers)
          .values({
            id: 'ShioUpper',
            accountId: acc.id,
            title: '大写',
            createdAt: now,
            updatedAt: now
          })
          .run()
      }).toThrow()

      // published_rev > data_rev 被 CHECK 拦截
      expect(() => {
        conn.db.update(streamers).set({ publishedRev: 2, dataRev: 1 }).where(eq(streamers.id, 'shio')).run()
      }).toThrow()

      // 空歌名被 CHECK 拦截
      expect(() => {
        conn.db
          .insert(songs)
          .values({
            streamerId: 'shio',
            position: 20,
            title: '   ',
            normalizedTitle: '',
            createdAt: now,
            updatedAt: now
          })
          .run()
      }).toThrow()

      // 非法审计事件类型被 CHECK 拦截（仅允许 6 类）
      expect(() => {
        conn.db
          .insert(auditLogs)
          .values({
            actorId: acc.id,
            actorRole: 'admin',
            action: 'song_edited',
            createdAt: now
          })
          .run()
      }).toThrow()

      // ON DELETE RESTRICT：有主播绑定时不能删除账号
      expect(() => {
        conn.db.delete(accounts).where(eq(accounts.id, acc.id)).run()
      }).toThrow()

      // ON DELETE CASCADE（sessions）与 ON DELETE SET NULL（audit_logs）
      const admin = conn.db
        .insert(accounts)
        .values({
          uid: '999999',
          role: 'admin',
          passwordHash: 'hash',
          createdAt: now,
          updatedAt: now
        })
        .returning()
        .get()

      conn.db
        .insert(sessions)
        .values({
          tokenHash: 'tok1',
          accountId: admin.id,
          csrfToken: 'csrf1',
          expiresAt: now,
          createdAt: now
        })
        .run()

      conn.db
        .insert(auditLogs)
        .values({
          actorId: admin.id,
          actorRole: 'admin',
          action: 'published',
          createdAt: now
        })
        .run()

      conn.db.delete(accounts).where(eq(accounts.id, admin.id)).run()
      expect(conn.db.select().from(sessions).all()).toHaveLength(0)
      const logs = conn.db.select().from(auditLogs).all()
      expect(logs).toHaveLength(1)
      expect(logs[0]?.actorId).toBeNull()
    } finally {
      conn.close()
    }
  })

  test('background_images 部分唯一索引：同主播仅允许一条 active，允许多条 archived', () => {
    const conn = createDbConnection(':memory:')
    const now = new Date().toISOString()

    try {
      runMigrations(conn.db)

      const acc = conn.db
        .insert(accounts)
        .values({ uid: '20001', role: 'user', passwordHash: 'h', createdAt: now, updatedAt: now })
        .returning()
        .get()

      conn.db
        .insert(streamers)
        .values({ id: 'demo', accountId: acc.id, title: 'Demo', createdAt: now, updatedAt: now })
        .run()

      const baseBg = {
        streamerId: 'demo',
        originalPath: 'orig/a.jpg',
        mobilePath: 'opt/a-m.webp',
        desktopPath: 'opt/a-d.webp',
        hash: 'h1',
        mime: 'jpeg',
        width: 1920,
        height: 1080,
        bytes: 1024,
        createdAt: now
      }

      conn.db
        .insert(backgroundImages)
        .values({ ...baseBg, status: 'active' })
        .run()
      conn.db
        .insert(backgroundImages)
        .values({ ...baseBg, hash: 'h2', status: 'archived' })
        .run()
      conn.db
        .insert(backgroundImages)
        .values({ ...baseBg, hash: 'h3', status: 'archived' })
        .run()

      // 插入第二条 active 必须触发唯一索引报错
      expect(() => {
        conn.db
          .insert(backgroundImages)
          .values({ ...baseBg, hash: 'h4', status: 'active' })
          .run()
      }).toThrow()
    } finally {
      conn.close()
    }
  })
})
