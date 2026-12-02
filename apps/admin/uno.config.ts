import { presetAntd } from '@antdv-next/unocss'
import { defineConfig, presetUno } from 'unocss'

export default defineConfig({
  presets: [
    // 限制 Antd 工具类走前缀（a-* / *-ant-*），避免覆盖 presetUno 基础工具类
    presetAntd({ allowUnprefixed: false }),
    presetUno()
  ],
  theme: {
    colors: {
      white: '#ffffff'
    },
    fontFamily: {
      sans: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Helvetica Neue', Arial, 'Noto Sans', sans-serif",
      mono: "'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', monospace"
    }
  }
})
