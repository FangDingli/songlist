<script setup lang="ts">
import { SafetyOutlined } from '@antdv-next/icons'

defineProps<{
  streamerLabel: string
}>()
</script>

<template>
  <div class="studio-admin-banner px-4 lg:px-6 py-1.5 text-xs flex items-center gap-2">
    <SafetyOutlined />
    <span>
      管理员代管模式：当前正在编辑 <strong>{{ streamerLabel }}</strong>，所有保存与发布操作均记入审计日志。
    </span>
  </div>
</template>
