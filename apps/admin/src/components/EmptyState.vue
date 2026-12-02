<script setup lang="ts">
import { Empty } from 'antdv-next'

defineProps<{
  title: string
  description?: string
}>()
</script>

<template>
  <div class="py-12 px-6 flex flex-col items-center justify-center text-center">
    <a-empty :image="Empty.PRESENTED_IMAGE_SIMPLE" :description="false" class="mb-3!" />
    <div class="text-sm font-600 a-color-text">{{ title }}</div>
    <p v-if="description" class="text-xs a-color-text-secondary mt-1.5 mb-0 max-w-380px leading-relaxed">
      {{ description }}
    </p>
    <div v-if="$slots.default" class="mt-4">
      <slot />
    </div>
  </div>
</template>
