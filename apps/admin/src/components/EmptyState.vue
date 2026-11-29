<script setup lang="ts">
defineProps<{
  title: string
  description?: string
}>()
</script>

<template>
  <div class="py-12 text-center">
    <a-empty :description="title">
      <p v-if="description" class="text-sm text-gray-500 mt-1 mb-4">{{ description }}</p>
      <slot />
    </a-empty>
  </div>
</template>
