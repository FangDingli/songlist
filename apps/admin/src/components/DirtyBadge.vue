<script setup lang="ts">
defineProps<{
  dirty: boolean
  published?: boolean
}>()
</script>

<template>
  <a-tag v-if="dirty" color="warning" class="m-0 inline-flex items-center gap-1.5">
    <span class="w-1.5 h-1.5 rounded-full bg-[#FAAD14] inline-block" />
    待发布
  </a-tag>
  <a-tag v-else-if="published === false" class="m-0 inline-flex items-center gap-1.5">
    <span class="w-1.5 h-1.5 rounded-full bg-[#8C8C8C] inline-block" />
    未发布
  </a-tag>
  <a-tag v-else color="success" class="m-0 inline-flex items-center gap-1.5">
    <span class="w-1.5 h-1.5 rounded-full bg-[#52C41A] inline-block" />
    已同步
  </a-tag>
</template>
