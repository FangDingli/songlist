<script setup lang="ts">
import { computed } from 'vue'
import { formatDate, formatDateTime } from '../utils/format'

// 显式区分组件名与 Web Component 标签 <relative-time>，避免 Volar 严格模板误判为递归组件
defineOptions({ name: 'RelativeTimeDisplay' })

const props = withDefaults(
  defineProps<{
    datetime: string | Date | null | undefined
    /** 无时间值时的占位文案 */
    fallback?: string
    /** 可选前置中文说明，如「发布于 」 */
    prefixText?: string
    /** 超过该 ISO 8601 时长后自动回落为中文日期，默认 30 天 */
    threshold?: string
    /** 是否包裹 Antdv-Next Tooltip 展示完整北京时间 */
    tooltip?: boolean
  }>(),
  {
    fallback: '—',
    prefixText: '',
    threshold: 'P30D',
    tooltip: true
  }
)

const normalizedIso = computed(() => {
  if (!props.datetime) return ''
  const d = props.datetime instanceof Date ? props.datetime : new Date(props.datetime)
  return Number.isNaN(d.getTime()) ? '' : d.toISOString()
})

const fullDateTime = computed(() => formatDateTime(props.datetime))
const fallbackText = computed(() => formatDate(props.datetime))
</script>

<template>
  <span v-if="!normalizedIso" class="tabular-nums">{{ fallback }}</span>

  <ATooltip v-else-if="tooltip" :title="fullDateTime">
    <span class="inline-flex items-center tabular-nums">
      <span v-if="prefixText">{{ prefixText }}</span>
      <!-- 显式清空 prefix 避免超阈值日期在中文下出现英文前缀「on 」；no-title 交由 Antdv Tooltip 统一提示 -->
      <relative-time
        :datetime="normalizedIso"
        lang="zh-CN"
        prefix=""
        time-zone="Asia/Shanghai"
        hour-cycle="h23"
        :threshold="threshold"
        no-title
      >
        {{ fallbackText }}
      </relative-time>
    </span>
  </ATooltip>

  <span v-else class="inline-flex items-center tabular-nums">
    <span v-if="prefixText">{{ prefixText }}</span>
    <relative-time
      :datetime="normalizedIso"
      lang="zh-CN"
      prefix=""
      time-zone="Asia/Shanghai"
      hour-cycle="h23"
      :threshold="threshold"
      no-title
    >
      {{ fallbackText }}
    </relative-time>
  </span>
</template>
