<script setup lang="ts">
import { theme, type ThemeConfig } from 'antdv-next'
import zhCN from 'antdv-next/locale/zh_CN'
import { computed } from 'vue'
import { isDark, themePrimary } from './composables/useTheme'

const FONT_SANS =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Helvetica Neue', Arial, 'Noto Sans', sans-serif"
const FONT_MONO =
  "'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', monospace"

/**
 * 保留 Antdv-Next 内置算法（defaultAlgorithm / darkAlgorithm）与语义色板（成功/警告/错误及中性层），
 * 仅将用户所选后台主题色注入 colorPrimary / colorInfo（驱动链接与主强调色），不影响主播观众端配置。
 */
const themeConfig = computed<ThemeConfig>(() => ({
  algorithm: isDark.value ? theme.darkAlgorithm : theme.defaultAlgorithm,
  token: {
    colorPrimary: themePrimary.value,
    colorInfo: themePrimary.value,
    borderRadius: 6,
    borderRadiusLG: 8,
    borderRadiusSM: 4,
    fontFamily: FONT_SANS,
    fontFamilyCode: FONT_MONO
  },
  components: {
    Layout: {
      headerHeight: 56,
      headerPadding: '0 24px',
      siderBg: isDark.value ? '#141414' : '#FAFAFA',
      headerBg: isDark.value ? '#141414' : '#FFFFFF'
    },
    Menu: {
      itemBg: 'transparent',
      subMenuItemBg: 'transparent',
      itemBorderRadius: 6,
      itemHeight: 36,
      itemMarginInline: 8
    },
    Table: {
      headerBorderRadius: 6
    }
  }
}))
</script>

<template>
  <AConfigProvider :locale="zhCN" :theme="themeConfig" :input="{ allowClear: { tabIndex: -1 } }">
    <AApp class="min-h-screen">
      <router-view />
    </AApp>
  </AConfigProvider>
</template>
