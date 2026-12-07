<script setup lang="ts">
import {
  ArrowLeftOutlined,
  DesktopOutlined,
  MobileOutlined,
  MoonOutlined,
  ReloadOutlined,
  SunOutlined
} from '@antdv-next/icons'
import { ViewerSonglistPage, withViewerIds, type ViewerMeta, type ViewerSong } from '@songlist/viewer-ui'
import { App, type SegmentedProps } from 'antdv-next'
import { computed, h, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ApiError, eden, unwrap } from '../api/client'
import EmptyState from '../components/EmptyState.vue'
import { isDark } from '../composables/useTheme'
import { loadPreviewDraft, type SettingsPreviewDraft } from '../utils/preview-draft'

type ViewportMode = 'desktop' | 'mobile'

const { message } = App.useApp()
const route = useRoute()
const router = useRouter()

const streamerId = computed(() => String(route.params.id ?? '').toLowerCase())
const useDraft = computed(() => route.query.draft === '1')

const loading = ref(false)
const errorText = ref('')
const dirty = ref(false)
const dataRev = ref(0)
const publishedRev = ref(0)
const serverMeta = ref<ViewerMeta | null>(null)
const draftOverride = ref<SettingsPreviewDraft | null>(null)
const songs = ref<ViewerSong[]>([])

const previewDark = ref(isDark.value)
const viewportMode = ref<ViewportMode>('desktop')

const viewportOptions: SegmentedProps['options'] = [
  { value: 'desktop', label: '桌面自适应', icon: h(DesktopOutlined) },
  { value: 'mobile', label: '手机 390px', icon: h(MobileOutlined) }
]

const effectiveMeta = computed<ViewerMeta>(() => {
  const base: ViewerMeta = serverMeta.value ?? { title: streamerId.value || '歌单预览' }
  const d = draftOverride.value
  if (!d) return base
  return {
    ...base,
    title: d.title || base.title,
    subtitle: d.subtitle,
    avatar: d.avatar,
    avatarManual: d.avatarManual,
    avatarLinkTarget: d.avatarLinkTarget ?? base.avatarLinkTarget,
    theme: d.theme,
    themeForced: d.themeForced,
    orderTemplate: d.orderTemplate,
    emptyFieldText: d.emptyFieldText,
    favicon: d.favicon,
    mobileCols: d.mobileCols ?? base.mobileCols
  }
})

function handleViewportChange(val: string | number) {
  if (val === 'desktop' || val === 'mobile') {
    viewportMode.value = val
  }
}

async function fetchPreview() {
  if (!streamerId.value) return
  loading.value = true
  errorText.value = ''
  try {
    const res = await unwrap(eden.api.streamers({ id: streamerId.value }).preview.get())
    serverMeta.value = res.config as ViewerMeta
    songs.value = withViewerIds(res.songs)
    dirty.value = res.dirty
    dataRev.value = res.dataRev
    publishedRev.value = res.publishedRev
    draftOverride.value = useDraft.value ? loadPreviewDraft(streamerId.value) : null
    document.title = `预览 · ${effectiveMeta.value.title}`
  } catch (err) {
    errorText.value = err instanceof ApiError ? err.message : '加载实时预览数据失败'
    message.error(errorText.value)
  } finally {
    loading.value = false
  }
}

function goBackToAdmin() {
  router.push(`/streamers/${streamerId.value}/songs`)
}

watch([streamerId, useDraft], () => {
  fetchPreview()
})

onMounted(() => {
  fetchPreview()
})
</script>

<template>
  <div class="min-h-screen relative pb-20" :class="viewportMode === 'mobile' ? 'a-bg-layout' : ''">
    <div v-if="loading && !serverMeta" class="min-h-screen flex items-center justify-center">
      <ASpin size="large" />
    </div>

    <div v-else-if="errorText" class="min-h-screen flex items-center justify-center p-6">
      <div class="console-panel max-w-440px w-full">
        <EmptyState title="无法加载预览" :description="errorText">
          <ASpace :size="8">
            <AButton @click="goBackToAdmin">返回管理后台</AButton>
            <AButton type="primary" @click="fetchPreview">重试</AButton>
          </ASpace>
        </EmptyState>
      </div>
    </div>

    <!-- 桌面自适应：全屏与真实观众页 100% 等比渲染 -->
    <template v-else-if="viewportMode === 'desktop'">
      <ViewerSonglistPage
        :streamerId="streamerId"
        :meta="effectiveMeta"
        :songs="songs"
        :dark="previewDark"
        :showImageExport="false"
        :showQrExport="false"
        @cycleTheme="previewDark = !previewDark"
      />
    </template>

    <!-- 手机模拟视口（390px 居中，transform: translateZ(0) 使内部固定背景层严格约束在手机框内） -->
    <div v-else class="py-6 px-4 flex justify-center">
      <div
        class="w-390px max-w-full min-h-760px rounded-[22px] overflow-hidden border a-border-border shadow-lg relative"
        style="transform: translateZ(0)"
      >
        <ViewerSonglistPage
          :streamerId="streamerId"
          :meta="effectiveMeta"
          :songs="songs"
          :dark="previewDark"
          :showImageExport="false"
          :showQrExport="false"
          forceMobilePreview
          @cycleTheme="previewDark = !previewDark"
        />
      </div>
    </div>

    <!-- 底部居中悬浮预览控制条（不遮挡顶部吸顶导航与筛选区） -->
    <div class="fixed bottom-4 left-1/2 -translate-x-1/2 z-90 max-w-[calc(100vw-24px)]">
      <div
        class="a-bg-container border a-border-border rounded-[10px] px-3 py-2 shadow-lg flex flex-wrap items-center gap-2.5 backdrop-blur-md"
      >
        <div class="flex items-center gap-2 pr-1">
          <ATag color="processing" class="m-0! font-600">实时预览</ATag>
          <code class="text-xs">/{{ streamerId }}</code>
          <ATag v-if="draftOverride" color="purple" class="m-0! text-[11px]!">含未保存配置草稿</ATag>
          <ATag v-else-if="dirty" color="warning" class="m-0! text-[11px]!">
            未发布 r{{ publishedRev }}→r{{ dataRev }}
          </ATag>
          <ATag v-else color="success" class="m-0! text-[11px]!">与线上一致</ATag>
        </div>

        <ADivider type="vertical" class="m-0! hidden sm:inline-block" />

        <ASegmented :value="viewportMode" :options="viewportOptions" size="small" @change="handleViewportChange" />

        <ATooltip :title="previewDark ? '切换为亮色预览' : '切换为暗黑预览'">
          <AButton size="small" @click="previewDark = !previewDark">
            <template #icon>
              <SunOutlined v-if="previewDark" />
              <MoonOutlined v-else />
            </template>
          </AButton>
        </ATooltip>

        <ATooltip title="重新加载最新数据">
          <AButton size="small" :loading="loading" @click="fetchPreview">
            <template #icon><ReloadOutlined /></template>
          </AButton>
        </ATooltip>

        <AButton size="small" type="text" @click="goBackToAdmin">
          <template #icon><ArrowLeftOutlined /></template>
          管理台
        </AButton>
      </div>
    </div>
  </div>
</template>
