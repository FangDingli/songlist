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
    <button
      type="button"
      class="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] text-xs font-600 text-inherit cursor-pointer hover:underline shrink-0"
      @click="router.push('/')"
    >
      <ArrowLeftOutlined class="text-[11px]" />
      <span>返回全部主播</span>
    </button>
  </div>
</template>
