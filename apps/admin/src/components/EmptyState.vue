<script setup lang="ts">
defineProps<{
  title: string
  description?: string
}>()
</script>

<template>
  <div class="py-14 text-center">
    <a-empty :description="title">
      <p v-if="description" class="text-sm studio-text-secondary mt-1 mb-4">{{ description }}</p>
      <slot />
    </a-empty>
  </div>
</template>
