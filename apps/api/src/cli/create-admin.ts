import { parseArgs } from 'node:util'
import { createDbConnection } from '../db/client'
import { createAdminAccount } from '../db/seed'
import { env } from '../env'

/**
 * 首个管理员引导 CLI：
 *   bun --filter @songlist/api create-admin --uid <B站UID> --password <强密码> [--force]
 */
if (import.meta.main) {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      uid: { type: 'string' },
      password: { type: 'string' },
      force: { type: 'boolean', default: false },
    },
    strict: true,
  })

  if (!values.uid || !values.password) {
    console.error('用法：bun --filter @songlist/api create-admin --uid <B站UID> --password <强密码> [--force]')
    process.exit(1)
  }

  const conn = createDbConnection(env.DATABASE_PATH)
  try {
    const account = await createAdminAccount(conn.db, {
      uid: values.uid,
      password: values.password,
      force: Boolean(values.force),
    })
    console.log(`管理员账号创建成功：id=${account.id}, uid=${account.uid}`)
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err))
    process.exit(1)
  } finally {
    conn.close()
  }
}
