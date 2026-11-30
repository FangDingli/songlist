<script setup lang="ts">
import { SafetyCertificateOutlined } from '@antdv-next/icons'

defineProps<{
  streamerLabel?: string
}>()
</script>

<template>
  <div
    class="studio-admin-banner px-4 lg:px-6 py-1.5 text-xs font-500 flex items-center gap-2"
    role="status"
  >
    <SafetyCertificateOutlined class="text-sm shrink-0" />
    <span class="truncate">
      管理员编辑模式<template v-if="streamerLabel"> · 当前操作对象：{{ streamerLabel }}</template>
    </span>
  </div>
</template>
