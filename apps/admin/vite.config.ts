import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  server: {
    port: 5173,
    proxy: {
      // 保留浏览器原始 Host/Origin，便于服务端做 Origin 与 CSRF 校验
      '/api': { target: 'http://127.0.0.1:3000', changeOrigin: false },
    },
  },
})
