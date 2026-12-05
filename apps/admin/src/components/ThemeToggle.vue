<script setup lang="ts">
import { DesktopOutlined, MoonOutlined, SunOutlined } from '@antdv-next/icons'
import type { MenuProps, SegmentedProps } from 'antdv-next'
import { computed, h } from 'vue'
import { isDark, setThemeMode, themeMode, type ThemeMode } from '../composables/useTheme'

withDefaults(
  defineProps<{
    /** segmented: Antdv-Next 三段式切换；icon: 紧凑下拉按钮 */
    variant?: 'segmented' | 'icon'
    block?: boolean
  }>(),
  {
    variant: 'icon',
    block: false
  }
)

const segmentedOptions: SegmentedProps['options'] = [
  { value: 'light', label: '浅色', icon: h(SunOutlined) },
  { value: 'dark', label: '暗黑', icon: h(MoonOutlined) },
  { value: 'system', label: '自动', icon: h(DesktopOutlined) }
]

const menu = computed<MenuProps>(() => ({
  selectedKeys: [themeMode.value],
  items: [
    { key: 'light', icon: () => h(SunOutlined), label: '浅色模式' },
    { key: 'dark', icon: () => h(MoonOutlined), label: '暗黑模式' },
    { key: 'system', icon: () => h(DesktopOutlined), label: '跟随系统' }
  ]
}))

function handleSegmentedChange(val: string | number) {
  if (val === 'light' || val === 'dark' || val === 'system') {
    setThemeMode(val)
  }
}

function handleMenuClick(info: { key: string | number }) {
  const key = String(info.key)
  if (key === 'light' || key === 'dark' || key === 'system') {
    setThemeMode(key as ThemeMode)
  }
}
</script>

<template>
  <ASegmented
    v-if="variant === 'segmented'"
    :value="themeMode"
    :options="segmentedOptions"
    :block="block"
    size="small"
    @change="handleSegmentedChange"
  />

  <ADropdown v-else placement="bottomRight" :menu="menu" @menuClick="handleMenuClick">
    <AButton type="text" size="small" class="inline-flex items-center justify-center w-8 h-8">
      <template #icon>
        <MoonOutlined v-if="isDark" />
        <SunOutlined v-else />
      </template>
    </AButton>
  </ADropdown>
</template>
