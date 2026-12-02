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
    }
  }
})
