<script setup lang="ts">
import { CoffeeOutlined } from '@antdv-next/icons'
import SupportQrPanel from './SupportQrPanel.vue'

const open = defineModel<boolean>('open', { default: false })
</script>

<template>
  <AModal v-model:open="open" :width="580" :footer="null">
    <template #title>
      <div class="flex items-center gap-2">
        <CoffeeOutlined class="a-color-primary" />
        <span>支持项目维护</span>
      </div>
    </template>

    <div class="pt-2 space-y-4">
      <div
        class="rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary px-4 py-3 text-xs leading-relaxed a-color-text-secondary"
      >
        本歌单系统面向主播
        <strong class="a-color-text">永久免费使用</strong>
        ，域名、服务器与日常维护均由个人自费承担。
        如果这套工具让你的直播点歌更省心，欢迎随心请作者喝杯咖啡，感谢每一份支持！
      </div>

      <SupportQrPanel compact />

      <div class="text-center text-[11px] a-color-text-tertiary">
        完全自愿，不影响任何功能使用；再次感谢你的喜欢与陪伴
      </div>
    </div>
  </AModal>
</template>
