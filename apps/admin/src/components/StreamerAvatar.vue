<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { toStreamerAccent } from '../utils/color'

const BILIBILI_AVATAR_API = 'https://workers.vrp.moe/api/bilibili/avatar'

const props = withDefaults(
  defineProps<{
    uid?: string | null
    avatar?: string | null
    avatarManual?: boolean
    title?: string
    theme?: string | null
    size?: number
    shape?: 'circle' | 'square'
  }>(),
  {
    uid: null,
    avatar: null,
    avatarManual: false,
    title: '',
    theme: null,
    size: 40,
    shape: 'circle'
  }
)

function thumbUrl(url: string): string {
  if (!/^https?:\/\/[^/]*hdslb\.com\//.test(url)) return url
  return url.includes('@') ? url : `${url}@120w_120h.webp`
}

const candidates = computed(() => {
  const list: string[] = []
  const uid = props.uid?.trim()
  const staticUrl = props.avatar?.trim()
  if (uid && !props.avatarManual) {
    list.push(`${BILIBILI_AVATAR_API}/${uid}`)
  }
  if (staticUrl) {
    list.push(thumbUrl(staticUrl))
  }
  return [...new Set(list)]
})

const idx = ref(0)
const failed = ref(false)
const loaded = ref(false)

watch(candidates, () => {
  idx.value = 0
  failed.value = false
  loaded.value = false
})

const currentSrc = computed(() => (failed.value ? '' : (candidates.value[idx.value] ?? '')))
const initial = computed(() => (props.title?.trim() || '?').slice(0, 1).toUpperCase())
const accent = computed(() => toStreamerAccent(props.theme))

/** 兜底图必须挂在包裹容器上，防止 img 加载失败隐藏时把兜底底图一同藏掉 */
const containerBgStyle = computed(() => {
  const staticUrl = props.avatar?.trim()
  if (staticUrl && !failed.value) {
    return {
      backgroundImage: `url("${thumbUrl(staticUrl)}")`,
      backgroundSize: 'cover',
      backgroundPosition: 'center'
    }
  }
  return {
    backgroundColor: accent.value
  }
})

function onError() {
  loaded.value = false
  if (idx.value + 1 < candidates.value.length) {
    idx.value += 1
  } else {
    failed.value = true
  }
}
</script>

<template>
  <div
    class="relative inline-flex items-center justify-center overflow-hidden shrink-0 select-none border a-border-border-secondary"
    :class="shape === 'circle' ? 'rounded-full' : 'rounded-[6px]'"
    :style="{
      width: `${size}px`,
      height: `${size}px`,
      ...containerBgStyle
    }"
  >
    <img
      v-if="currentSrc"
      :src="currentSrc"
      :alt="title || '头像'"
      referrerpolicy="no-referrer"
      class="w-full h-full object-cover block transition-opacity duration-150"
      :class="loaded ? 'opacity-100' : 'opacity-0'"
      @load="loaded = true"
      @error="onError"
    />
    <span
      v-if="!currentSrc || !loaded"
      class="absolute inset-0 flex items-center justify-center text-white font-600 leading-none pointer-events-none"
      :style="{ fontSize: `${Math.max(12, Math.round(size * 0.4))}px` }"
    >
      {{ initial }}
    </span>
  </div>
</template>
