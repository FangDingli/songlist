<script setup lang="ts">
import { ArrowLeftOutlined, SafetyCertificateOutlined } from '@antdv-next/icons'
import { useRouter } from 'vue-router'

defineProps<{
  streamerLabel: string
}>()

const router = useRouter()
</script>

<template>
  <div class="admin-banner px-4 lg:px-6 py-1.5 text-xs flex flex-wrap items-center justify-between gap-2">
    <div class="flex items-center gap-2 min-w-0">
      <SafetyCertificateOutlined class="text-sm shrink-0" />
      <span class="truncate">
        管理员编辑中：当前正在查看 / 修改
        <strong>{{ streamerLabel }}</strong>
        ，关键操作将记入审计日志
      </span>
    </div>
    <AButton type="text" size="small" class="px-2! text-xs! font-600 text-inherit! shrink-0" @click="router.push('/')">
      <template #icon><ArrowLeftOutlined class="text-[11px]" /></template>
      返回全部主播
    </AButton>
  </div>
</template>
