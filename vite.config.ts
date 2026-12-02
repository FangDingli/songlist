import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { fileURLToPath, URL } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import UnoCSS from 'unocss/vite'
import { applyStreamerOrder, readStreamerOrder } from './scripts/lib/streamer-order.mjs'

const MIME_MAP: Record<string, string> = {
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png'
}

/**
 * dev 专用本地数据中间件：
 * - 若后台已生成 data-publish/streamers.json，优先从 data-publish 提供
 *   /streamers.json、/streamers/* 与 /bg/*（便于本地验证「后台发布 → 观众页刷新」闭环）；
 * - 否则回退到旧暂存区 data-local/streamers，不破坏原有开发体验。
 */
function localData(): Plugin {
  const localDir = fileURLToPath(new URL('./data-local/streamers', import.meta.url))
  const publishRoot = fileURLToPath(new URL('./data-publish', import.meta.url))
  const jsonType = 'application/json;charset=utf-8'
  return {
    name: 'local-data',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0]
        const decodedUrl = decodeURIComponent(url)
        const hasPublish = existsSync(`${publishRoot}/streamers.json`)

        if (decodedUrl === '/streamers.json') {
          if (hasPublish) {
            res.setHeader('Content-Type', jsonType)
            res.setHeader('Cache-Control', 'no-cache')
            res.end(readFileSync(`${publishRoot}/streamers.json`))
            return
          }
          const list = existsSync(localDir)
            ? applyStreamerOrder(
                readdirSync(localDir, { withFileTypes: true })
                  .filter(e => e.isDirectory())
                  .filter(e => existsSync(`${localDir}/${e.name}/config.json`))
                  .map(e => ({
                    id: e.name,
                    config: JSON.parse(readFileSync(`${localDir}/${e.name}/config.json`, 'utf8'))
                  })),
                // 首页展示顺序:order.json 数组序(集中管理),未列出的按 id 字典序垫底
                readStreamerOrder(localDir)
              )
            : []
          res.setHeader('Content-Type', jsonType)
          res.end(JSON.stringify(list))
          return
        }

        if (decodedUrl.startsWith('/streamers/')) {
          if (hasPublish) {
            const pubFile = `${publishRoot}${decodedUrl}`
            if (existsSync(pubFile) && statSync(pubFile).isFile()) {
              res.setHeader('Content-Type', jsonType)
              res.setHeader('Cache-Control', 'no-cache')
              res.end(readFileSync(pubFile))
              return
            }
          }
          const file = fileURLToPath(new URL(`./data-local${decodedUrl}`, import.meta.url))
          if (existsSync(file) && statSync(file).isFile()) {
            res.setHeader('Content-Type', jsonType)
            res.end(readFileSync(file))
            return
          }
        }

        if (decodedUrl.startsWith('/bg/') && hasPublish) {
          const pubBg = `${publishRoot}${decodedUrl}`
          if (existsSync(pubBg) && statSync(pubBg).isFile()) {
            const ext = decodedUrl.slice(decodedUrl.lastIndexOf('.')).toLowerCase()
            res.setHeader('Content-Type', MIME_MAP[ext] ?? 'application/octet-stream')
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
            res.end(readFileSync(pubBg))
            return
          }
        }

        next()
      })
    }
  }
}

export default defineConfig({
  plugins: [vue(), UnoCSS(), localData()],
  server: {
    // 观众站固定 5174，避免与管理后台（5173，对应 .env APP_ORIGIN）抢端口或 IPv4/IPv6 串台
    port: 5174,
    strictPort: true
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    }
  }
})
