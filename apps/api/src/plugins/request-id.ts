import { Elysia } from 'elysia'

/** 请求追踪 ID 插件：为每个请求附加 X-Request-Id，不在日志里打印敏感头或正文 */
export const requestIdPlugin = new Elysia({ name: 'request-id-plugin' }).derive(
  { as: 'global' },
  ({ request, set }) => {
    const incoming = request.headers.get('x-request-id')?.trim()
    const requestId = incoming && incoming.length <= 64 ? incoming : crypto.randomUUID()
    set.headers['x-request-id'] = requestId
    return { requestId }
  }
)
