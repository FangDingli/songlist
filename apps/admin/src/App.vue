<script setup lang="ts">
import { computed } from 'vue'
import { theme } from 'antdv-next'
import zhCN from 'antdv-next/locale/zh_CN'
import { isDark } from './composables/useTheme'

const themeConfig = computed(() => ({
  algorithm: isDark.value ? theme.darkAlgorithm : theme.defaultAlgorithm,
  token: {
    colorPrimary: isDark.value ? '#3B82F6' : '#2563EB',
    borderRadius: 10,
    ...(isDark.value
      ? {
          colorBgLayout: '#0B0F19',
          colorBgContainer: '#111827',
          colorBgElevated: '#182235',
          colorBorderSecondary: 'rgba(148, 163, 184, 0.14)',
        }
      : {
          colorBgLayout: '#F3F5FA',
          colorBgContainer: '#FFFFFF',
          colorBorderSecondary: 'rgba(15, 23, 42, 0.08)',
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
