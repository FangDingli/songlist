import { join } from 'node:path'
import { createDbConnection } from '../db/client'
import { env, ROOT_DIR } from '../env'
import { applyLocalMigration, prepareLocalMigration } from '../modules/migrate/local'
import { RateLimiter } from '../plugins/rate-limit'
import { LocalDirTarget } from '../publish/targets'

function parseArgs(argv: string[]) {
  const mode = argv.includes('--apply') ? 'apply' : argv.includes('--prepare') ? 'prepare' : null
  const json = argv.includes('--json')
  const dryRun = argv.includes('--dry-run')
  const skipBg = argv.includes('--skip-bg')

  const getValue = (flag: string): string | undefined => {
    const idx = argv.indexOf(flag)
    if (idx >= 0 && argv[idx + 1] && !argv[idx + 1]!.startsWith('--')) {
      return argv[idx + 1]
    }
    const prefix = `${flag}=`
    const found = argv.find(a => a.startsWith(prefix))
    return found ? found.slice(prefix.length) : undefined
  }

  const onlyRaw = getValue('--only')
  const onlyIds = onlyRaw
    ? onlyRaw
        .split(',')
        .map(s => s.trim())
        .filter(Boolean)
    : undefined

  const dataLocalDir = getValue('--source') ?? join(ROOT_DIR, 'data-local/streamers')
  const publicDir = getValue('--public') ?? join(ROOT_DIR, 'public')

  return { mode, json, dryRun, skipBg, onlyIds, dataLocalDir, publicDir }
}

function printUsage() {
  console.log(`用法：
  bun scripts/migrate-local.ts --prepare [--source <dir>] [--json]
  bun scripts/migrate-local.ts --apply   [--source <dir>] [--only id1,id2] [--skip-bg] [--dry-run]

说明：
  --prepare  扫描 data-local/streamers 产出候选主播清单，并与数据库账号/UID 核对
  --apply    校验目标主播均已由管理员建号且 UID 一致后，导入配置/别名/歌曲/顺序及背景图（不自动建号、不自动发布）`)
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (!args.mode) {
    printUsage()
    process.exit(1)
  }

  const conn = createDbConnection(env.DATABASE_PATH)
  const deps = {
    db: conn.db,
    sqlite: conn.sqlite,
    env,
    publishTarget: new LocalDirTarget({
      publishDir: env.PUBLISH_DIR,
      publicBaseUrl: env.PUBLIC_BASE_URL
    }),
    rateLimiter: new RateLimiter()
  }

  try {
    if (args.mode === 'prepare') {
      const result = prepareLocalMigration(deps, args.dataLocalDir)
      if (args.json) {
        console.log(JSON.stringify(result, null, 2))
        return
      }

      console.log(`本地数据源：${result.dataLocalDir}`)
      console.log(
        `共扫描 ${result.totalDirs} 位主播：就绪 ${result.summary.ready} | 未建号 ${result.summary.accountMissing} | UID不一致 ${result.summary.uidMismatch} | 异常 ${result.summary.invalid}\n`
      )

      const rows = result.candidates.map(c => ({
        id: c.id,
        uid: c.uid ?? '(缺失)',
        title: c.title,
        songs: c.songCount,
        order: c.displayOrder ?? '-',
        bg: c.bg ? [c.bg.desktop ? 'desktop' : '', c.bg.mobile ? 'mobile' : ''].filter(Boolean).join('+') : '-',
        status: c.status,
        note: c.reason ?? 'OK'
      }))
      console.table(rows)
      return
    }

    const applied = await applyLocalMigration(deps, {
      dataLocalDir: args.dataLocalDir,
      publicDir: args.publicDir,
      onlyIds: args.onlyIds,
      skipBg: args.skipBg,
      dryRun: args.dryRun
    })

    if (args.json) {
      console.log(JSON.stringify(applied, null, 2))
      return
    }

    console.log(
      `${applied.dryRun ? '[DRY-RUN] ' : ''}迁移完成：共处理 ${applied.applied.length} 位主播（未自动发布，请核对后执行 publish:local 或在后台发布）`
    )
    for (const item of applied.applied) {
      console.log(
        `  - ${item.id} (UID ${item.uid}): ${item.songCount} 首歌, ${item.aliasCount} 别名, order=${item.displayOrder ?? '-'}, bg=${item.bgMigrated.length} 张`
      )
    }
    if (applied.warnings.length > 0) {
      console.warn('\n告警信息：')
      for (const w of applied.warnings) console.warn(`  ! ${w}`)
    }
  } finally {
    conn.close()
  }
}

main().catch(err => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
