<script setup lang="ts">
import { ViewerSonglistPage } from '@songlist/viewer-ui'
import { computed, onMounted, ref, shallowRef, watchEffect } from 'vue'
import LandingPage from '@/components/LandingPage.vue'
import OverlayPage from '@/components/OverlayPage.vue'
import QrModal from '@/components/QrModal.vue'
import SonglistImageModal from '@/components/SonglistImageModal.vue'
import { useTheme } from '@/composables/useTheme'
import { DATA_BASE_URL, FALLBACK_META, dataUrl } from '@/config'
import type { Song, StreamerMeta } from '@/types'
import { resolveAvatar } from '@/utils/avatar'
import { withIds } from '@/utils/songs'
import { getViewerRoute } from '@/utils/streamer'
import { applyStreamerTheme } from '@/utils/theme'

const { mode, resolved, cycleMode } = useTheme()

/* ---------- 路径识别与静态数据加载 ---------- */
const viewerRoute = getViewerRoute()
const isLanding = computed(() => viewerRoute.kind === 'landing')
const isOverlay = computed(() => viewerRoute.kind === 'overlay')
const streamerId = ref<string | null>(viewerRoute.kind === 'landing' ? null : viewerRoute.streamerId)
const meta = ref<StreamerMeta>({ ...FALLBACK_META })
const songs = shallowRef<Song[]>([])
const dataStatus = ref<'loading' | 'ready' | 'not-found'>('loading')

/** 拉取 json：配置了数据源时优先，404/网络失败回落同源仓库文件（兜底） */
async function fetchJson(path: string): Promise<unknown | null> {
  if (DATA_BASE_URL) {
    try {
      const res = await fetch(dataUrl(path), { cache: 'no-cache' })
      if (res.ok) return await res.json()
    } catch {
      /* 数据源不可达，回落同源 */
    }
  }
  try {
    const res = await fetch(path, { cache: 'no-cache' })
    if (res.ok) return await res.json()
  } catch {
    /* 同源也失败 */
  }
  return null
}

async function loadStreamerData() {
  if (isLanding.value || isOverlay.value) return
  let id = streamerId.value as string

  let config = (await fetchJson(`/streamers/${id}/config.json`)) as StreamerMeta | null
  if (!config) {
    const manifest = (await fetchJson('/streamers.json')) as Array<{ id: string; config: StreamerMeta }> | null
    const hit = manifest?.find(s => s.config.aliases?.some(a => a.trim().toLowerCase() === id.toLowerCase()))
    if (hit) {
      id = hit.id
      streamerId.value = id
      config = hit.config
    }
  }
  if (!config) {
    dataStatus.value = 'not-found'
    return
  }
  meta.value = { ...FALLBACK_META, ...config }

  const songsRaw = await fetchJson(`/streamers/${id}/songs.json`)
  if (!songsRaw) {
    dataStatus.value = 'not-found'
    return
  }
  try {
    songs.value = withIds(songsRaw)
    dataStatus.value = 'ready'
  } catch {
    dataStatus.value = 'not-found'
  }
}

onMounted(loadStreamerData)

watchEffect(() => {
  if (isOverlay.value) return
  document.title = isLanding.value ? '省心的主播歌单展示' : meta.value.title
})

watchEffect(() => {
  if (isOverlay.value) return
  applyStreamerTheme(meta.value.theme, resolved.value === 'dark', meta.value.themeForced)
})

// 站点 favicon：优先主播配置，缺省动态解析/头像
watchEffect(() => {
  if (isOverlay.value) return
  const href = meta.value.favicon || resolveAvatar(meta.value)
  if (!href) return
  let link = document.querySelector('link[rel="icon"]') as HTMLLinkElement | null
  if (!link) {
    link = document.createElement('link')
    link.rel = 'icon'
    document.head.appendChild(link)
  }
  link.href = href
})

const themeTitle = computed(() =>
  mode.value === 'auto'
    ? '主题：跟随系统（点击切换为亮色）'
    : mode.value === 'light'
      ? '主题：亮色（点击切换为暗色）'
      : '主题：暗色（点击切换为跟随系统）'
)

const showQr = ref(false)
const showImageModal = ref(false)
const qrUrl = computed(() => `${location.origin}/${streamerId.value}`)
</script>

<template>
  <LandingPage v-if="isLanding" />

  <OverlayPage v-else-if="isOverlay" :streamer-id="streamerId ?? ''" />

  <template v-else-if="dataStatus === 'ready'">
    <ViewerSonglistPage
      :streamer-id="streamerId ?? ''"
      :meta="meta"
      :songs="songs"
      :dark="resolved === 'dark'"
      :theme-mode-label="themeTitle"
      @cycle-theme="cycleMode"
      @open-qr="showQr = true"
      @open-image-modal="showImageModal = true"
    >
      <template #footer="{ dataMeta }">
        <footer class="text-center px-16px pt-12px pb-32px text-12px text-text-secondary">
          <p>
            制作:
            <a
              href="https://space.bilibili.com/23598218"
              target="_blank"
              rel="noopener noreferrer"
              class="text-brand-strong hover:underline underline-offset-2px"
            >
              归墟丶
            </a>
            · with GLM-5.3-Flash ·
            <a href="/" class="text-brand-strong hover:underline underline-offset-2px">关于本站</a>
          </p>
          <p class="mt-4px">
            特别鸣谢:
            <a
              href="https://space.bilibili.com/94843915"
              target="_blank"
              rel="noopener noreferrer"
              class="text-brand-strong hover:underline underline-offset-2px"
            >
              来只奶茶
            </a>
          </p>
          <p class="mt-4px">{{ dataMeta }}</p>
        </footer>
      </template>
    </ViewerSonglistPage>

    <!-- 二维码弹窗 -->
    <QrModal
      :open="showQr"
      :url="qrUrl"
      :logo="resolveAvatar(meta)"
      :logo-fallback="meta.avatar"
      :title="meta.title"
      @close="showQr = false"
    />

    <!-- 图片歌单生成 -->
    <SonglistImageModal :open="showImageModal" :songs="songs" :meta="meta" @close="showImageModal = false" />
  </template>

  <div v-else class="min-h-screen bg-bg-base flex items-center justify-center p-24px">
    <div v-if="dataStatus === 'not-found'" class="surface-card max-w-440px w-full py-56px px-24px text-center">
      <p class="text-36px lh-none">🔍</p>
      <p class="mt-16px text-16px font-bold text-text-primary">没有找到主播「{{ streamerId }}」</p>
      <p class="mt-8px text-13px text-text-secondary">检查一下网址拼写，或返回首页查看已收录的主播</p>
      <a
        href="/"
        class="mt-16px inline-flex items-center h-36px px-16px rounded-lg bg-brand-soft text-brand-strong text-14px font-bold hover:opacity-80 transition-opacity"
      >
        返回首页
      </a>
    </div>

    <div v-else class="surface-card max-w-360px w-full py-56px px-24px text-center">
      <div class="i-carbon-music text-40px text-brand animate-pulse mx-auto"></div>
      <p class="mt-12px text-14px text-text-secondary">正在加载歌单…</p>
    </div>
  </div>
</template>
