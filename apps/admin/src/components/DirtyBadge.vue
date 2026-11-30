<script setup lang="ts">
defineProps<{
  dirty: boolean
  published?: boolean
}>()
</script>

<template>
  <span
    v-if="dirty"
    class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-500 bg-amber-500/15 text-amber-600 dark:text-amber-300 border border-amber-500/25"
  >
    <span class="w-1.5 h-1.5 rounded-full bg-amber-500 status-dot-pulse" />
    待发布
  </span>
  <span
    v-else-if="published === false"
    class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-500 bg-slate-500/12 studio-text-secondary border studio-border"
  >
    <span class="w-1.5 h-1.5 rounded-full bg-slate-400" />
    未发布
  </span>
  <span
    v-else
    class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-500 bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 border border-emerald-500/25"
  >
    <span class="w-1.5 h-1.5 rounded-full bg-emerald-500" />
    已同步线上
  </span>
</template>
