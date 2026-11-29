import { defineConfig, presetUno } from 'unocss'
import { presetAntd } from '@antdv-next/unocss'

export default defineConfig({
  presets: [
    presetUno(),
    presetAntd(),
  ],
})
