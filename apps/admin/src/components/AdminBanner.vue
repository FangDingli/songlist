<script setup lang="ts">
import { SafetyCertificateOutlined } from '@antdv-next/icons'

defineProps<{
  streamerLabel?: string
}>()
</script>

<template>
  <div
    class="bg-amber-50 border-b border-amber-200 px-4 py-2 text-amber-900 text-sm flex items-center gap-2"
    role="status"
  >
    <SafetyCertificateOutlined />
    <span>
      管理员编辑中<template v-if="streamerLabel">：你正在查看/修改「{{ streamerLabel }}」的数据</template>
    </span>
  </div>
</template>
