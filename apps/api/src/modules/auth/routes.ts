import { Elysia } from 'elysia'
import type { AppDeps } from '../../deps'
import { CSRF_COOKIE_NAME, serializeCookie } from '../../lib/cookies'
import { requireAuth } from '../../plugins/auth'
import { assertWriteCsrf } from '../../plugins/csrf'
import { extractClientIp } from '../../plugins/rate-limit'
import { loginSchema, passwordSchema } from './schemas'
import {
  changeOwnPassword,
  listAccessibleStreamerRefs,
  loginAccount,
  logoutAccount,
  toPublicAccount,
} from './service'

export function createAuthRoutes(deps: AppDeps) {
  return new Elysia({ prefix: '/auth' })
    .post(
      '/login',
      async ({ body, request, set }) => {
        // 登录前尚无会话，豁免 X-CSRF-Token，但仍强制校验 Origin / Sec-Fetch-Site
        assertWriteCsrf({ request, env: deps.env, skipCsrfToken: true })

        const ip = extractClientIp(request, deps.env.TRUST_PROXY)
        const userAgent = request.headers.get('user-agent')
        const result = await loginAccount(deps, body, { ip, userAgent })

        set.headers['set-cookie'] = result.setCookies
        return {
          account: result.account,
          streamers: result.streamers,
        }
      },
      { body: loginSchema },
    )
    .post('/logout', ({ request, set }) => {
      const ctx = requireAuth(deps, request, { allowMustChangePassword: true })
      const clearCookies = logoutAccount(deps, ctx)
      set.headers['set-cookie'] = clearCookies
      set.status = 204
      return null
    })
    .get('/me', ({ request, set }) => {
      const ctx = requireAuth(deps, request, { allowMustChangePassword: true })
      if (ctx.csrfCookieMissing) {
        // 若浏览器丢失非 HttpOnly 的 songlist_csrf，从当前会话原样补发
        set.headers['set-cookie'] = serializeCookie(CSRF_COOKIE_NAME, ctx.session.csrfToken, {
          httpOnly: false,
          secure: deps.env.COOKIE_SECURE,
          sameSite: 'Lax',
          path: '/',
          maxAge: deps.env.SESSION_TTL_DAYS * 86400,
        })
      }
      return {
        account: toPublicAccount(ctx.account),
        streamers: listAccessibleStreamerRefs(deps.db, ctx.account),
      }
    })
    .post(
      '/password',
      async ({ body, request, set }) => {
        const ctx = requireAuth(deps, request, { allowMustChangePassword: true })
        const ip = extractClientIp(request, deps.env.TRUST_PROXY)
        await changeOwnPassword(deps, ctx, body, ip)
        set.status = 204
        return null
      },
      { body: passwordSchema },
    )
}
