<script setup lang="ts">
defineProps<{
  dirty: boolean
  published?: boolean
}>()
</script>

<template>
  <a-tag v-if="dirty" color="warning">有未发布改动</a-tag>
  <a-tag v-else-if="published === false" color="default">尚未发布</a-tag>
  <a-tag v-else color="success">已同步线上</a-tag>
</template>
