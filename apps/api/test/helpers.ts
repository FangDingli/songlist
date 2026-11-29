import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp, type App } from '../src/app'
import { createDbConnection, type DbConnection } from '../src/db/client'
import { runMigrations } from '../src/db/migrate'
import { createAdminAccount } from '../src/db/seed'
import type { AppDeps } from '../src/deps'
import { parseEnv } from '../src/env'
import { CSRF_COOKIE_NAME, getSessionCookieName } from '../src/lib/cookies'
import { RateLimiter } from '../src/plugins/rate-limit'
import { LocalDirTarget } from '../src/publish/targets'

export const TEST_ORIGIN = 'http://localhost:5173'

export interface TestSession {
  cookieHeader: string
  csrfToken: string
  sessionToken: string
}

export interface TestContext {
  app: App
  deps: AppDeps
  conn: DbConnection
  workDir: string
  cleanup: () => Promise<void>
  login: (uid: string, password: string) => Promise<{ res: Response; session: TestSession | null }>
  req: (
    path: string,
    opts?: {
      method?: string
      session?: TestSession | null
      body?: unknown
      formData?: FormData
      origin?: string | null
      csrfToken?: string | null
      headers?: Record<string, string>
    },
  ) => Promise<Response>
}

function extractSetCookies(res: Response): string[] {
  const getter = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie
  if (typeof getter === 'function') {
    return getter.call(res.headers)
  }
  const single = res.headers.get('set-cookie')
  return single ? [single] : []
}

export function parseSessionFromResponse(res: Response, cookieSecure = false): TestSession | null {
  const cookies = extractSetCookies(res)
  const sessionName = getSessionCookieName(cookieSecure)
  let sessionToken = ''
  let csrfToken = ''

  for (const raw of cookies) {
    const first = raw.split(';')[0] ?? ''
    const eq = first.indexOf('=')
    if (eq <= 0) continue
    const k = first.slice(0, eq).trim()
    const v = decodeURIComponent(first.slice(eq + 1).trim())
    if (k === sessionName) sessionToken = v
    if (k === CSRF_COOKIE_NAME) csrfToken = v
  }

  if (!sessionToken || !csrfToken) return null
  return {
    sessionToken,
    csrfToken,
    cookieHeader: `${sessionName}=${encodeURIComponent(sessionToken)}; ${CSRF_COOKIE_NAME}=${encodeURIComponent(csrfToken)}`,
  }
}

export async function createTestContext(
  envOverrides: Record<string, string | undefined> = {},
): Promise<TestContext> {
  const workDir = await mkdtemp(join(tmpdir(), 'songlist-api-test-'))
  const env = parseEnv(
    {
      NODE_ENV: 'test',
      DATABASE_PATH: ':memory:',
      UPLOAD_DIR: join(workDir, 'uploads'),
      PUBLISH_DIR: join(workDir, 'publish'),
      TMP_DIR: join(workDir, 'tmp'),
      BACKUP_DIR: join(workDir, 'backups'),
      APP_ORIGIN: TEST_ORIGIN,
      COOKIE_SECURE: 'false',
      TRUST_PROXY: 'false',
      ...envOverrides,
    },
    workDir,
  )

  const conn = createDbConnection(env.DATABASE_PATH)
  runMigrations(conn.db)

  const publishTarget = new LocalDirTarget({
    publishDir: env.PUBLISH_DIR,
    publicBaseUrl: env.PUBLIC_BASE_URL,
  })
  const rateLimiter = new RateLimiter()
  const deps: AppDeps = {
    db: conn.db,
    sqlite: conn.sqlite,
    env,
    publishTarget,
    rateLimiter,
  }
  const app = createApp(deps)

  const req: TestContext['req'] = async (path, opts = {}) => {
    const method = (opts.method ?? 'GET').toUpperCase()
    const headers = new Headers(opts.headers ?? {})

    if (opts.origin !== null && ['POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) {
      headers.set('origin', opts.origin ?? TEST_ORIGIN)
    }

    if (opts.session) {
      headers.set('cookie', opts.session.cookieHeader)
      if (opts.csrfToken !== null && ['POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) {
        headers.set('x-csrf-token', opts.csrfToken ?? opts.session.csrfToken)
      }
    } else if (opts.csrfToken) {
      headers.set('x-csrf-token', opts.csrfToken)
    }

    let bodyInit: RequestInit['body']
    if (opts.formData) {
      bodyInit = opts.formData
    } else if (opts.body !== undefined) {
      headers.set('content-type', 'application/json')
      bodyInit = JSON.stringify(opts.body)
    }

    return app.handle(
      new Request(`http://localhost${path}`, {
        method,
        headers,
        body: bodyInit,
      }),
    )
  }

  const login: TestContext['login'] = async (uid, password) => {
    const res = await req('/api/auth/login', {
      method: 'POST',
      body: { uid, password },
      csrfToken: null,
    })
    const session = res.status === 200 ? parseSessionFromResponse(res, env.COOKIE_SECURE) : null
    return { res, session }
  }

  return {
    app,
    deps,
    conn,
    workDir,
    login,
    req,
    cleanup: async () => {
      conn.close()
      Bun.gc(true)
      await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    },
  }
}

export async function seedDefaultAdmin(ctx: TestContext, uid = '100001', password = 'AdminStrongPassword!1') {
  await createAdminAccount(ctx.deps.db, { uid, password })
  const { session } = await ctx.login(uid, password)
  if (!session) throw new Error('测试管理员登录失败')
  return { uid, password, session }
}
