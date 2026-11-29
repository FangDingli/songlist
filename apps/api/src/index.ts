import { createApp } from './app'

const host = Bun.env.HOST ?? '127.0.0.1'
const port = Number(Bun.env.PORT ?? 3000)

const app = createApp()
app.listen({ hostname: host, port })

console.log(`songlist api listening on http://${host}:${port}`)
