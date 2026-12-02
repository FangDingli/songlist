<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    dirty: boolean
    published?: boolean
    dataRev?: number
    publishedRev?: number
  }>(),
  {
    published: true,
    dataRev: undefined,
    publishedRev: undefined
  }
)

const tooltipText = computed(() => {
  if (props.dataRev === undefined || props.publishedRev === undefined) return ''
  if (props.publishedRev === 0) return `草稿版本 rev ${props.dataRev} · 尚未首次发布`
  if (props.dirty) return `数据库 rev ${props.dataRev} · 线上 rev ${props.publishedRev}，点击发布同步`
  return `数据库与线上已同步（rev ${props.publishedRev}）`
})

const stateMeta = computed(() => {
  if (props.dirty) {
    return {
      color: 'warning' as const,
      dotStatus: 'warning' as const,
      label: '待发布'
    }
  }
  if (props.published === false) {
    return {
      color: 'default' as const,
      dotStatus: 'default' as const,
      label: '未发布'
    }
  }
  return {
    color: 'success' as const,
    dotStatus: 'success' as const,
    label: '已同步'
  }
})
</script>

<template>
  <a-tooltip :title="tooltipText || undefined">
    <a-tag :color="stateMeta.color" class="m-0! inline-flex items-center gap-1.5 select-none">
      <a-badge :status="stateMeta.dotStatus" />
      <span>{{ stateMeta.label }}</span>
    </a-tag>
  </a-tooltip>
</template>
