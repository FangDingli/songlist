<script setup lang="ts">
import { computed } from 'vue'
import { theme } from 'antdv-next'
import zhCN from 'antdv-next/locale/zh_CN'
import { isDark } from './composables/useTheme'

const themeConfig = computed(() => ({
  algorithm: isDark.value ? theme.darkAlgorithm : theme.defaultAlgorithm,
  token: {
    colorPrimary: '#1677FF',
    borderRadius: 6,
    borderRadiusLG: 8,
    borderRadiusSM: 4,
    ...(isDark.value
      ? {
          colorBgLayout: '#000000',
          colorBgContainer: '#141414',
          colorBgElevated: '#1F1F1F',
          colorBorderSecondary: '#303030',
        }
      : {
          colorBgLayout: '#F5F5F5',
          colorBgContainer: '#FFFFFF',
          colorBorderSecondary: '#F0F0F0',
        }),
  },
}))
</script>

<template>
  <a-config-provider :locale="zhCN" :theme="themeConfig">
    <a-app>
      <router-view />
    </a-app>
  </a-config-provider>
</template>
