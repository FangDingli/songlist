<script setup lang="ts">
import { computed, h } from 'vue'
import type { MenuProps } from 'antdv-next'
import { DesktopOutlined, MoonOutlined, SunOutlined } from '@antdv-next/icons'
import { isDark, setThemeMode, themeMode, type ThemeMode } from '../composables/useTheme'

const menu = computed<MenuProps>(() => ({
  selectedKeys: [themeMode.value],
  items: [
    { key: 'light', icon: () => h(SunOutlined), label: '亮色模式' },
    { key: 'dark', icon: () => h(MoonOutlined), label: '暗黑模式' },
    { key: 'system', icon: () => h(DesktopOutlined), label: '跟随系统' },
  ],
}))

function handleClick(info: { key: string | number }) {
  const key = String(info.key)
  if (key === 'light' || key === 'dark' || key === 'system') {
    setThemeMode(key as ThemeMode)
  }
}
</script>

<template>
  <a-dropdown placement="bottomRight" :menu="menu" @menu-click="handleClick">
    <a-button type="text" shape="circle" aria-label="切换主题模式">
      <template #icon>
        <MoonOutlined v-if="isDark" />
        <SunOutlined v-else />
      </template>
    </a-button>
  </a-dropdown>
</template>
