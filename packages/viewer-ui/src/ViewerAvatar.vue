<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { viewerAvatarCandidates, viewerAvatarFallbackBg, viewerAvatarThumb } from './avatar'

const props = withDefaults(
  defineProps<{
    uid?: string
    avatar?: string
    avatarManual?: boolean
    src?: string
    fallback?: string
    size?: number
    alt?: string
    spinning?: boolean
  }>(),
  {
    size: 44,
    alt: '主播头像',
    spinning: false
  }
)

const fallbackSrc = computed(() => props.fallback?.trim() || props.avatar?.trim() || '')

const candidates = computed(() => {
  const list = props.src?.trim()
    ? [props.src.trim(), props.fallback?.trim() ?? '']
    : viewerAvatarCandidates({ uid: props.uid, avatar: props.avatar, avatarManual: props.avatarManual })
  return [...new Set(list.filter(Boolean))]
})

const failed = ref(0)
watch([() => props.uid, () => props.avatar, () => props.avatarManual, () => props.src, () => props.fallback], () => {
  failed.value = 0
})

const current = computed(() => candidates.value[failed.value] ?? '')
const bg = computed(() => viewerAvatarFallbackBg(fallbackSrc.value))

function degrade() {
  failed.value++
}
</script>

<template>
  <!-- 兜底图必须设在包裹 img 的容器上，避免 img 失败隐藏后连带丢失兜底图 -->
  <div
    class="va-wrap"
    :class="{ 'va-spin': spinning }"
    :style="{
      width: `${size}px`,
      height: `${size}px`,
      backgroundImage: bg || undefined
    }"
  >
    <img
      v-if="current"
      :src="viewerAvatarThumb(current, size > 72 ? '200w_200h' : '100w_100h')"
      class="va-img"
      :alt="alt"
      referrerpolicy="no-referrer"
      @error="degrade"
    />
    <svg
      v-else
      viewBox="0 0 24 24"
      class="va-note"
      :style="{ width: `${Math.round(size * 0.45)}px`, height: `${Math.round(size * 0.45)}px` }"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M9 18V5l12-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="16" r="3" />
    </svg>
  </div>
</template>

<style scoped>
.va-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  border-radius: 9999px;
  overflow: hidden;
  background-color: rgb(var(--v-brand, 22 119 255) / 0.12);
  background-size: cover;
  background-position: center;
  color: rgb(var(--v-brand-strong, 9 88 217));
}

.va-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  border-radius: 9999px;
  display: block;
}

.va-spin {
  animation: va-disc-spin 16s linear infinite;
}

@keyframes va-disc-spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .va-spin {
    animation: none;
  }
}
</style>
