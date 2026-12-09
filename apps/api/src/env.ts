import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import { z } from 'zod'

/**
 * 仓库根目录定位：通过 bun --filter @songlist/api 运行时 cwd 为 apps/api，
 * 因此必须按 import.meta.dir 向上定位根目录，避免相对路径落错目录。
 */
export const ROOT_DIR = resolve(import.meta.dir, '../../..')

/** 解析简单 .env 文件（仅填充当前进程未显式设置的变量，避免覆盖外部注入配置） */
function loadRootDotEnv(rootDir: string): Record<string, string> {
  const filePath = resolve(rootDir, '.env')
  if (!existsSync(filePath)) return {}
  const result: Record<string, string> = {}
  const lines = readFileSync(filePath, 'utf8').split(/\r?\n/)
  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq <= 0) continue
    const key = line.slice(0, eq).trim()
    let val = line.slice(eq + 1).trim()
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1)
    }
    result[key] = val
  }
  return result
}

const boolFromEnv = z.preprocess(v => {
  if (typeof v === 'boolean') return v
  if (typeof v === 'string') {
    const lower = v.trim().toLowerCase()
    if (lower === 'true' || lower === '1') return true
    if (lower === 'false' || lower === '0' || lower === '') return false
  }
  return v
}, z.boolean())

const rawEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),

  DATABASE_PATH: z.string().min(1).default('./data/app.db'),
  UPLOAD_DIR: z.string().min(1).default('./data/uploads'),
  PUBLISH_DIR: z.string().min(1).default('./data-publish'),
  TMP_DIR: z.string().min(1).default('./data/tmp'),
  BACKUP_DIR: z.string().min(1).default('./data/backups'),

  PUBLIC_BASE_URL: z.string().default(''),
  PUBLISH_TARGET: z.enum(['local', 'cf']).default('local'),
  APP_ORIGIN: z.string().min(1).default('http://localhost:5173'),
  COOKIE_SECURE: boolFromEnv.default(false),
  TRUST_PROXY: boolFromEnv.default(false),

  MAX_IMAGE_MB: z.coerce.number().positive().default(5),
  MAX_EXCEL_MB: z.coerce.number().positive().default(5),
  MAX_EXCEL_ROWS: z.coerce.number().int().positive().default(10000),
  MAX_STREAMER_UPLOAD_MB: z.coerce.number().positive().default(100),
  SESSION_TTL_DAYS: z.coerce.number().int().positive().default(7),

  CF_ACCOUNT_ID: z.string().default(''),
  CF_API_TOKEN: z.string().default(''),
  CF_DATA_WORKER: z.string().default('vupsong-config-data'),

  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info')
})

export type Env = z.infer<typeof rawEnvSchema> & { ROOT_DIR: string }

/** 将相对路径统一按仓库根目录解析，绝对路径与 :memory: 保持原样 */
export function resolveRootPath(value: string, rootDir = ROOT_DIR): string {
  if (value === ':memory:' || isAbsolute(value)) return value
  return resolve(rootDir, value)
}

/** 解析并校验环境变量（支持测试传入自定义 overrides 与 rootDir） */
export function parseEnv(overrides?: Record<string, string | undefined>, rootDir = ROOT_DIR): Env {
  const fromFile = overrides ? {} : loadRootDotEnv(rootDir)
  const merged = overrides ?? { ...fromFile, ...process.env }
  const parsed = rawEnvSchema.parse(merged)
  return {
    ...parsed,
    ROOT_DIR: rootDir,
    DATABASE_PATH: resolveRootPath(parsed.DATABASE_PATH, rootDir),
    UPLOAD_DIR: resolveRootPath(parsed.UPLOAD_DIR, rootDir),
    PUBLISH_DIR: resolveRootPath(parsed.PUBLISH_DIR, rootDir),
    TMP_DIR: resolveRootPath(parsed.TMP_DIR, rootDir),
    BACKUP_DIR: resolveRootPath(parsed.BACKUP_DIR, rootDir),
    PUBLIC_BASE_URL: parsed.PUBLIC_BASE_URL.replace(/\/+$/, '')
  }
}

export const env = parseEnv()
