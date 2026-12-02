import { UID_RE } from '@songlist/shared'
import { eq } from 'drizzle-orm'
import { createDbConnection, type AppDb } from './client'
import { runMigrations } from './migrate'
import { accounts, type AccountRow } from './schema'
import { env } from '../env'
import { AppError } from '../lib/errors'
import { assertStrongPassword, hashPassword } from '../lib/password'
import { nowIso } from '../lib/time'
import { insertAudit } from '../modules/audit/service'

export interface CreateAdminOptions {
  uid: string
  password: string
  /** 已有管理员时必须显式传 force=true 才允许再次通过 CLI 建管理员 */
  force?: boolean
}

/**
 * 引导首个管理员账号（或灾后恢复用）。
 * 严禁用于日常创建普通主播账号（主播建号一律走后台 /admin/accounts → 新建主播）。
 */
export async function createAdminAccount(db: AppDb, opts: CreateAdminOptions): Promise<AccountRow> {
  const uid = opts.uid.trim()
  if (!UID_RE.test(uid)) {
    throw new AppError('VALIDATION_ERROR', 400, 'UID 必须是 1-20 位数字')
  }
  assertStrongPassword(opts.password, { uid })

  const existingAdmin = db.select({ id: accounts.id }).from(accounts).where(eq(accounts.role, 'admin')).get()
  if (existingAdmin && !opts.force) {
    throw new AppError('CONFLICT', 409, '已存在管理员账号，如需强制创建请传入 --force')
  }

  const dup = db.select({ id: accounts.id }).from(accounts).where(eq(accounts.uid, uid)).get()
  if (dup) {
    throw new AppError('DUPLICATE_UID', 409, `UID ${uid} 已被占用`)
  }

  const passwordHash = await hashPassword(opts.password)
  const now = nowIso()

  return db.transaction(tx => {
    const created = tx
      .insert(accounts)
      .values({
        uid,
        role: 'admin',
        passwordHash,
        mustChangePassword: 0,
        status: 'active',
        createdAt: now,
        updatedAt: now
      })
      .returning()
      .get()

    insertAudit(tx, {
      actorId: null,
      actorRole: 'system',
      action: 'account_changed',
      targetType: 'account',
      targetId: String(created.id),
      detail: { targetAccountId: created.id, change: 'create_admin_cli', uid }
    })

    return created
  })
}

if (import.meta.main) {
  const uid = Bun.env.SEED_ADMIN_UID
  const password = Bun.env.SEED_ADMIN_PASSWORD
  if (!uid || !password) {
    console.error(
      '请通过 SEED_ADMIN_UID 与 SEED_ADMIN_PASSWORD 环境变量指定初始管理员，或使用 bun run cli:create-admin'
    )
    process.exit(1)
  }
  const conn = createDbConnection(env.DATABASE_PATH)
  try {
    runMigrations(conn.db)
    const acc = await createAdminAccount(conn.db, { uid, password })
    console.log(`初始管理员已创建：id=${acc.id} uid=${acc.uid}`)
  } finally {
    conn.close()
  }
}
