<script setup lang="ts">
import { BgColorsOutlined, CheckOutlined } from '@antdv-next/icons'
import type { Color } from 'antdv-next'
import { computed, ref, watch } from 'vue'
import {
  ADMIN_THEME_PRESETS,
  isDefaultPrimary,
  resetThemePrimary,
  setThemePrimary,
  themePrimary
} from '../composables/useTheme'
import { contrastWithWhite } from '../utils/color'

withDefaults(
  defineProps<{
    placement?: 'bottomRight' | 'bottomLeft' | 'topRight' | 'topLeft'
  }>(),
  {
    placement: 'bottomRight'
  }
)

const open = ref(false)
const hexDraft = ref(themePrimary.value)

watch(themePrimary, val => {
  hexDraft.value = val
})

const currentPresetName = computed(
  () => ADMIN_THEME_PRESETS.find(p => p.hex === themePrimary.value.toUpperCase())?.name ?? '自定义'
)

const isLowContrast = computed(() => contrastWithWhite(themePrimary.value) < 3)

function getPickerContainer(trigger: HTMLElement): HTMLElement {
  return trigger.parentElement ?? trigger
}

function isPresetActive(hex: string): boolean {
  return themePrimary.value.toUpperCase() === hex.toUpperCase()
}

function handlePickerChange(value: Color) {
  const hex = value.toHexString?.()
  if (hex) setThemePrimary(hex)
}

function handleHexInput(raw: string) {
  hexDraft.value = raw
  const candidate = raw.trim().startsWith('#') ? raw.trim() : `#${raw.trim()}`
  if (/^#[0-9a-f]{6}$/i.test(candidate)) {
    setThemePrimary(candidate)
  }
}

function commitHexDraft() {
  const raw = hexDraft.value.trim()
  const candidate = raw.startsWith('#') ? raw : `#${raw}`
  if (!setThemePrimary(candidate)) {
    hexDraft.value = themePrimary.value
  }
}
</script>

<template>
  <a-popover v-model:open="open" trigger="click" :placement="placement">
    <template #content>
      <div class="w-284px space-y-3">
        <!-- 头部：标题与重置 -->
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2 min-w-0">
            <span class="text-xs font-600 a-color-text">后台主题色</span>
            <span class="text-[11px] a-color-text-tertiary truncate">{{ currentPresetName }}</span>
          </div>
          <a-button
            v-if="!isDefaultPrimary"
            type="link"
            size="small"
            class="px-0! h-auto! text-xs!"
            @click="resetThemePrimary"
          >
            恢复默认
          </a-button>
          <span v-else class="text-[11px] a-color-text-tertiary">默认</span>
        </div>

        <p class="text-[11px] a-color-text-tertiary m-0 leading-snug">
          仅切换当前管理后台界面主色，不影响主播观众端配色。
        </p>

        <!-- 预设色板（Antdv-Next 色系，4×2 紧凑布局） -->
        <div class="grid grid-cols-2 gap-1.5">
          <button
            v-for="preset in ADMIN_THEME_PRESETS"
            :key="preset.hex"
            type="button"
            :aria-pressed="isPresetActive(preset.hex)"
            class="px-2.5 py-1.5 rounded-[6px] border text-left flex items-center justify-between gap-2 cursor-pointer transition-colors"
            :class="
              isPresetActive(preset.hex)
                ? 'a-border-primary a-bg-primary-bg a-color-primary font-600'
                : 'a-border-border-secondary a-bg-container a-color-text-secondary hover:a-border-border'
            "
            @click="setThemePrimary(preset.hex)"
          >
            <span class="inline-flex items-center gap-2 min-w-0">
              <span
                class="w-3.5 h-3.5 rounded-[3px] shrink-0"
                :style="{
                  backgroundColor: preset.hex,
                  boxShadow: 'inset 0 0 0 1px rgba(0, 0, 0, 0.12)'
                }"
              />
              <span class="text-xs truncate">{{ preset.name }}</span>
            </span>
            <CheckOutlined v-if="isPresetActive(preset.hex)" class="text-[11px] shrink-0" />
          </button>
        </div>

        <!-- 自定义色值 -->
        <div class="pt-2.5 border-t a-border-border-secondary space-y-2">
          <div class="flex items-center justify-between text-[11px]">
            <span class="font-600 a-color-text-tertiary">自定义色值</span>
            <span class="font-mono a-color-text-tertiary uppercase">{{ themePrimary }}</span>
          </div>

          <div class="flex items-center gap-2">
            <a-color-picker
              size="small"
              disabled-alpha
              :value="themePrimary"
              :get-popup-container="getPickerContainer"
              @change="handlePickerChange"
            />
            <a-input
              :value="hexDraft"
              size="small"
              :maxlength="7"
              placeholder="#1677FF"
              class="font-mono flex-1"
              @update:value="handleHexInput"
              @press-enter="commitHexDraft"
              @blur="commitHexDraft"
            />
          </div>

          <div v-if="isLowContrast" class="text-[11px] a-color-warning leading-snug">
            该颜色偏浅，浅色模式下主按钮白字对比度偏低。
          </div>
        </div>
      </div>
    </template>

    <a-tooltip :title="open ? '' : '后台主题色'">
      <a-button
        type="text"
        size="small"
        aria-label="切换后台主题色"
        class="h-8! px-2! inline-flex items-center gap-1.5"
      >
        <span
          class="w-3.5 h-3.5 rounded-[3px] shrink-0"
          :style="{
            backgroundColor: themePrimary,
            boxShadow: 'inset 0 0 0 1px rgba(0, 0, 0, 0.15)'
          }"
        />
        <BgColorsOutlined class="text-xs a-color-text-secondary" />
      </a-button>
    </a-tooltip>
  </a-popover>
</template>
