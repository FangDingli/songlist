<script setup lang="ts">
import { parseOverlayConfig } from '@songlist/shared'
import { ViewerOverlayMarquee } from '@songlist/viewer-ui'
import { onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { DATA_BASE_URL, FALLBACK_META, dataUrl } from '@/config'
import type { Song, StreamerMeta } from '@/types'
import { withIds } from '@/utils/songs'

const props = defineProps<{
  streamerId: string
}>()

// 后台同步为透明底，确保 OBS 浏览器源首帧即透明不闪底色
document.documentElement.classList.add('overlay-transparent')
document.body.classList.add('overlay-transparent')

const overlayConfig = parseOverlayConfig(window.location.search)
const resolvedId = ref(props.streamerId)
const meta = ref<StreamerMeta>({ ...FALLBACK_META })
const songs = shallowRef<Song[]>([])
const status = ref<'loading' | 'ready' | 'not-found'>('loading')

// 记录上次拉取到的原始歌曲文本，用于定时静默刷新时避免无变动重绘
let lastSongsText = ''
let pollTimer: ReturnType<typeof setInterval> | null = null

/** 每 5 分钟静默轮询一次已发布歌单，主播直播中途发布新歌无需手动刷新 OBS 源 */
const POLL_INTERVAL_MS = 5 * 60 * 1000

async function fetchText(path: string): Promise<string | null> {
  if (DATA_BASE_URL) {
    try {
      const res = await fetch(dataUrl(path), { cache: 'no-cache' })
      if (res.ok) return await res.text()
    } catch {
      /* 数据源不可达，回落同源 */
    }
  }
  try {
    const res = await fetch(path, { cache: 'no-cache' })
    if (res.ok) return await res.text()
  } catch {
    /* 同源也失败 */
  }
  return null
}

async function fetchJson(path: string): Promise<unknown | null> {
  const text = await fetchText(path)
  if (text === null) return null
  try {
    return JSON.parse(text) as unknown
  } catch {
    return null
  }
}

async function refreshSongs(id: string): Promise<boolean> {
  const text = await fetchText(`/streamers/${id}/songs.json`)
  if (text === null) return false
  if (text === lastSongsText) return true
  try {
    const parsed = JSON.parse(text) as unknown
    songs.value = withIds(parsed)
    lastSongsText = text
    return true
  } catch {
    return false
  }
}

async function loadOverlayData() {
  let id = props.streamerId
  let config = (await fetchJson(`/streamers/${id}/config.json`)) as StreamerMeta | null
  if (!config) {
    const manifest = (await fetchJson('/streamers.json')) as Array<{ id: string; config: StreamerMeta }> | null
    const hit = manifest?.find(s => s.config.aliases?.some(a => a.trim().toLowerCase() === id.toLowerCase()))
    if (hit) {
      id = hit.id
      resolvedId.value = id
      config = hit.config
    }
  }
  if (!config) {
    status.value = 'not-found'
    return
  }

  meta.value = { ...FALLBACK_META, ...config }
  document.title = `${meta.value.title} · 滚动歌单`

  const ok = await refreshSongs(id)
  if (!ok) {
    status.value = 'not-found'
    return
  }
  status.value = 'ready'

  pollTimer = setInterval(() => {
    void refreshSongs(resolvedId.value)
  }, POLL_INTERVAL_MS)
}

onMounted(() => {
  void loadOverlayData()
})

onBeforeUnmount(() => {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
  document.documentElement.classList.remove('overlay-transparent')
  document.body.classList.remove('overlay-transparent')
})
</script>

<template>
  <main class="w-screen h-screen overflow-hidden bg-transparent">
    <ViewerOverlayMarquee
      v-if="status === 'ready'"
      :songs="songs"
      :config="overlayConfig"
      :empty-field-text="meta.emptyFieldText"
    />

    <div
      v-else-if="status === 'not-found'"
      class="w-full h-full flex items-center justify-center p-16px text-center text-14px font-semibold text-white"
      style="text-shadow: 0 1px 4px rgba(0, 0, 0, 0.85)"
    >
      未找到主播「{{ streamerId }}」的已发布歌单
    </div>
  </main>
</template>
