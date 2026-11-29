import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import UnoCSS from 'unocss/vite'
import Components from 'unplugin-vue-components/vite'
import { AntdvNextResolver } from '@antdv-next/auto-import-resolver'

export default defineConfig({
  plugins: [
    vue(),
    UnoCSS(),
    Components({
      // antdv-next/global 已声明全局组件类型，关闭 dts 生成避免产生冗余文件
      dts: false,
      resolvers: [AntdvNextResolver({ resolveIcons: true })],
    }),
  ],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      // 保留浏览器原始 Host/Origin，便于服务端做 Origin 与 CSRF 校验
      '/api': { target: 'http://127.0.0.1:3000', changeOrigin: false },
    },
  },
})
