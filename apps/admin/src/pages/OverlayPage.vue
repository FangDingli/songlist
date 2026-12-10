<script setup lang="ts">
import {
  CheckOutlined,
  CopyOutlined,
  ExportOutlined,
  ImportOutlined,
  PauseCircleOutlined,
  PlayCircleOutlined,
  QuestionCircleOutlined,
  ReloadOutlined,
  UndoOutlined
} from '@antdv-next/icons'
import {
  buildOverlayUrl,
  DEFAULT_OVERLAY_CONFIG,
  filterOverlaySongs,
  getOverlayRecommendedSize,
  isBlankOrUnknown,
  isHorizontalOverlay,
  normalizeOverlayConfig,
  OVERLAY_FONT_PRESETS,
  OVERLAY_LIMITS,
  OVERLAY_PRESETS,
  parseOverlayConfig,
  songLangs,
  songTags,
  type OverlayAlign,
  type OverlayBgMode,
  type OverlayCols,
  type OverlayConfig,
  type OverlayDirection,
  type OverlayFontWeight,
  type OverlayHeaderPos,
  type OverlayPaidFilter,
  type OverlayPreset,
  type OverlayTextEffect
} from '@songlist/shared'
import {
  computeViewerTheme,
  ViewerOverlayMarquee,
  withViewerIds,
  type ViewerMeta,
  type ViewerSong
} from '@songlist/viewer-ui'
import { App, type Color, type SegmentedProps } from 'antdv-next'
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { ApiError, eden, unwrap } from '../api/client'
import OverlayPlainTextPanel from '../components/OverlayPlainTextPanel.vue'
import { auth } from '../stores/auth'

type PageMode = 'browser' | 'plaintext'
type BackdropMode = 'checker' | 'dark-scene' | 'light-scene' | 'chroma'
type ConfigTabKey = 'layout' | 'style' | 'content'
type OriginMode = 'prod' | 'local'

const PUBLIC_ORIGIN = 'https://vupsong.com'
const LOCAL_VIEWER_ORIGIN = 'http://localhost:5174'
const IS_DEV = import.meta.env.DEV

const SAMPLE_SONGS: ViewerSong[] = [
  { id: 1, title: '晴天', singer: '周杰伦', lang: '国语', genre: '流行/怀旧' },
  { id: 2, title: 'Lemon', singer: '米津玄师', lang: '日语', genre: '日系/流行', paid: '30SC' },
  { id: 3, title: '起风了', singer: '买辣椒也用券', lang: '国语', genre: '流行' },
  { id: 4, title: '打上花火', singer: 'DAOKO × 米津玄师', lang: '日语', genre: '二次元/日系' },
  { id: 5, title: '稻香', singer: '周杰伦', lang: '国语', genre: '民谣/流行' },
  { id: 6, title: '群青', singer: 'YOASOBI', lang: '日语', genre: '燃曲/二次元', paid: '舰长' },
  { id: 7, title: '后来', singer: '刘若英', lang: '国语', genre: '抒情/经典' },
  { id: 8, title: '夜に駆ける', singer: 'YOASOBI', lang: '日语', genre: '流行/日系' }
]

const HEADER_TEMPLATES = ['点歌发送：点歌 歌名', '直播间弹幕发送「点歌 + 歌名」点歌', '今日歌单 · 欢迎点歌'] as const

const TEXT_COLOR_PRESETS = [
  {
    label: '推荐直播间高可读色',
    colors: ['#FFFFFF', '#F8FAFC', '#FEF08A', '#FDE68A', '#BAE6FD', '#FBCFE8', '#1F2937', '#0F172A']
  }
]

const ACCENT_COLOR_PRESETS = [
  {
    label: '推荐强调色',
    colors: ['#FB7299', '#1677FF', '#F59E0B', '#10B981', '#8B5CF6', '#EC4899', '#06B6D4', '#EF4444']
  }
]

const BG_COLOR_PRESETS = [
  {
    label: '推荐底板色',
    colors: ['#0F172A', '#1E293B', '#000000', '#18181B', '#1E1B4B', '#FFFFFF', '#F8FAFC', '#FFF1F2']
  }
]

const STROKE_COLOR_PRESETS = [
  {
    label: '常用描边色',
    colors: ['#000000', '#1F2937', '#0F172A', '#FFFFFF', '#FB7299', '#1677FF', '#8B5CF6', '#F59E0B']
  }
]

const { message } = App.useApp()
const route = useRoute()
const streamerId = computed(() => String(route.params.id ?? '').toLowerCase())

const loading = ref(false)
const streamerMeta = ref<ViewerMeta | null>(null)
const serverSongs = ref<ViewerSong[]>([])
const isDirty = ref(false)
const publishedRev = ref(0)

const pageMode = ref<PageMode>('browser')
const form = reactive<OverlayConfig>({ ...DEFAULT_OVERLAY_CONFIG })
const activeTab = ref<ConfigTabKey>('layout')
const backdrop = ref<BackdropMode>('checker')
const previewPaused = ref(false)
const copied = ref(false)
const originMode = ref<OriginMode>('prod')
const guideOpen = ref(false)
const importModalOpen = ref(false)
const importUrlInput = ref('')
const shadowAutoDisabledNotice = ref(false)
const marqueeRef = ref<InstanceType<typeof ViewerOverlayMarquee> | null>(null)

let copyTimer: ReturnType<typeof setTimeout> | null = null
let suppressStrokeAutoShadow = false

/** 兼容历史仅使用 effect=stroke 的草稿或旧链接，迁移到独立描边字段便于编辑 */
function migrateLegacyStrokeConfig(cfg: OverlayConfig): OverlayConfig {
  if (cfg.effect === 'stroke' && cfg.strokeWidth === 0) {
    return {
      ...cfg,
      strokeWidth: cfg.effectSize,
      strokeColor: cfg.effectColor,
      effect: 'none'
    }
  }
  return cfg
}

function assignFormSilently(next: OverlayConfig) {
  suppressStrokeAutoShadow = true
  Object.assign(form, next)
  shadowAutoDisabledNotice.value = false
  void nextTick(() => {
    suppressStrokeAutoShadow = false
  })
}

/* ---------- 本地草稿记忆（按主播隔离，方便下次打开继续调整） ---------- */
function draftStorageKey(id: string): string {
  return `songlist-admin:overlay-draft:${id}`
}

function loadDraftForStreamer(id: string) {
  let next: OverlayConfig = { ...DEFAULT_OVERLAY_CONFIG }
  if (id) {
    try {
      const raw = window.localStorage.getItem(draftStorageKey(id))
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<OverlayConfig>
        next = migrateLegacyStrokeConfig(normalizeOverlayConfig(parsed))
      }
    } catch {
      /* 忽略损坏或不可用的 localStorage */
    }
  }
  assignFormSilently(next)
}

function saveDraftForStreamer(id: string) {
  if (!id) return
  try {
    window.localStorage.setItem(draftStorageKey(id), JSON.stringify({ ...form }))
  } catch {
    /* ignore */
  }
}

/* ---------- 拉取主播最新歌单用于实时预览与筛选候选 ---------- */
async function fetchStreamerPreviewData() {
  if (!streamerId.value) return
  loading.value = true
  try {
    const res = await unwrap(eden.api.streamers({ id: streamerId.value }).preview.get())
    streamerMeta.value = res.config as ViewerMeta
    serverSongs.value = withViewerIds(res.songs)
    isDirty.value = res.dirty
    publishedRev.value = res.publishedRev
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '加载主播歌单失败，预览将暂用示例数据')
    serverSongs.value = []
  } finally {
    loading.value = false
  }
}

const usingSampleSongs = computed(() => serverSongs.value.length === 0)
const previewSongs = computed(() => (usingSampleSongs.value ? SAMPLE_SONGS : serverSongs.value))

const matchedSongCount = computed(
  () =>
    filterOverlaySongs(previewSongs.value, {
      paidFilter: form.paidFilter,
      lang: form.lang,
      genre: form.genre
    }).length
)

const availableLangs = computed(() => {
  const counts = new Map<string, number>()
  for (const s of previewSongs.value) {
    for (const l of songLangs(s)) {
      if (!isBlankOrUnknown(l)) counts.set(l, (counts.get(l) ?? 0) + 1)
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => ({ value: name, label: `${name} (${count})` }))
})

const availableGenres = computed(() => {
  const counts = new Map<string, number>()
  for (const s of previewSongs.value) {
    for (const g of songTags(s)) {
      if (!isBlankOrUnknown(g)) counts.set(g, (counts.get(g) ?? 0) + 1)
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => ({ value: name, label: `${name} (${count})` }))
})

const isHorizontal = computed(() => isHorizontalOverlay(form.dir))
const recommendedSize = computed(() => getOverlayRecommendedSize(form))

const effectiveOrigin = computed(() => (IS_DEV && originMode.value === 'local' ? LOCAL_VIEWER_ORIGIN : PUBLIC_ORIGIN))
const overlayUrl = computed(() => buildOverlayUrl(effectiveOrigin.value, streamerId.value || 'demo', form))

const streamerBrandColor = computed(() => {
  const rawTheme = streamerMeta.value?.theme ?? (auth.current?.id === streamerId.value ? auth.current.theme : null)
  return computeViewerTheme(rawTheme ?? undefined, false, Boolean(streamerMeta.value?.themeForced)).brand
})

/* ---------- 控件选项与类型收敛 ---------- */
const pageModeOptions: SegmentedProps['options'] = [
  { value: 'browser', label: '浏览器源（透明实时滚动）' },
  { value: 'plaintext', label: '纯文本导出（OBS 文本源）' }
]

const dirOptions: SegmentedProps['options'] = [
  { value: 'up', label: '向上滚动' },
  { value: 'down', label: '向下滚动' },
  { value: 'left', label: '向左跑马灯' },
  { value: 'right', label: '向右跑马灯' }
]

const colsOptions: SegmentedProps['options'] = [
  { value: 1, label: '单列' },
  { value: 2, label: '双列' },
  { value: 3, label: '三列' }
]

const alignOptions: SegmentedProps['options'] = [
  { value: 'left', label: '左对齐' },
  { value: 'center', label: '居中' },
  { value: 'right', label: '右对齐' }
]

const weightOptions: SegmentedProps['options'] = [
  { value: 400, label: '常规' },
  { value: 500, label: '中等' },
  { value: 600, label: '半粗' },
  { value: 700, label: '加粗' }
]

const effectOptions: SegmentedProps['options'] = [
  { value: 'none', label: '无阴影' },
  { value: 'shadow', label: '柔和阴影' }
]

const bgModeOptions: SegmentedProps['options'] = [
  { value: 'transparent', label: '完全透明' },
  { value: 'panel', label: '整体半透底框' },
  { value: 'card', label: '单条胶囊卡' }
]

const paidFilterOptions: SegmentedProps['options'] = [
  { value: 'all', label: '全部歌曲' },
  { value: 'free', label: '仅免费歌' },
  { value: 'paid', label: '仅付费 / SC' }
]

const headerPosOptions = computed<SegmentedProps['options']>(() => [
  { value: 'top', label: isHorizontal.value ? '左侧（开头）' : '顶部' },
  { value: 'bottom', label: '底部' }
])

const backdropOptions: SegmentedProps['options'] = [
  { value: 'checker', label: '透明网格' },
  { value: 'dark-scene', label: '深色画面' },
  { value: 'light-scene', label: '亮色画面' },
  { value: 'chroma', label: '绿幕' }
]

const originModeOptions: SegmentedProps['options'] = [
  { value: 'prod', label: '线上地址' },
  { value: 'local', label: '本地 5174' }
]

const fontSelectValue = computed(() => {
  const hit = OVERLAY_FONT_PRESETS.find(f => f.value === form.font)
  return hit ? hit.value : '__custom__'
})

const fontSelectOptions = computed(() => [
  ...OVERLAY_FONT_PRESETS.map(f => ({ value: f.value, label: f.label })),
  { value: '__custom__', label: '自定义本机字体名' }
])

function handlePageModeChange(v: string | number) {
  if (v === 'browser' || v === 'plaintext') {
    pageMode.value = v
  }
}

function handleDirChange(v: string | number) {
  if (v === 'up' || v === 'down' || v === 'left' || v === 'right') {
    form.dir = v as OverlayDirection
  }
}

function handleColsChange(v: string | number) {
  if (v === 1 || v === 2 || v === 3) {
    form.cols = v as OverlayCols
  }
}

function handleAlignChange(v: string | number) {
  if (v === 'left' || v === 'center' || v === 'right') {
    form.align = v as OverlayAlign
  }
}

function handleWeightChange(v: string | number) {
  if (v === 400 || v === 500 || v === 600 || v === 700) {
    form.weight = v as OverlayFontWeight
  }
}

function handleEffectChange(v: string | number) {
  if (v === 'none' || v === 'shadow') {
    form.effect = v as OverlayTextEffect
    if (v === 'shadow') {
      shadowAutoDisabledNotice.value = false
    }
  }
}

function handleBgModeChange(v: string | number) {
  if (v === 'transparent' || v === 'panel' || v === 'card') {
    form.bgMode = v as OverlayBgMode
  }
}

function handlePaidFilterChange(v: string | number) {
  if (v === 'all' || v === 'free' || v === 'paid') {
    form.paidFilter = v as OverlayPaidFilter
  }
}

function handleHeaderPosChange(v: string | number) {
  if (v === 'top' || v === 'bottom') {
    form.headerPos = v as OverlayHeaderPos
  }
}

function handleBackdropChange(v: string | number) {
  if (v === 'checker' || v === 'dark-scene' || v === 'light-scene' || v === 'chroma') {
    backdrop.value = v
  }
}

function handleOriginModeChange(v: string | number) {
  if (v === 'prod' || v === 'local') {
    originMode.value = v
  }
}

function handleFontPresetSelect(val: unknown) {
  if (typeof val !== 'string') return
  if (val === '__custom__') return
  form.font = val
}

function handleColorUpdate(
  field: 'color' | 'subColor' | 'accentColor' | 'strokeColor' | 'effectColor' | 'bgColor',
  val: Color
) {
  const hex = val.toHexString?.()
  if (hex) {
    form[field] = hex.toUpperCase()
    if (field === 'strokeColor' && form.strokeWidth === 0) {
      form.strokeWidth = 2
    }
  }
}

function applyPreset(preset: OverlayPreset) {
  assignFormSilently(migrateLegacyStrokeConfig(normalizeOverlayConfig({ ...form, ...preset.patch })))
  message.success(`已套用预设「${preset.name}」`)
}

function applyStreamerBrandColor(field: 'color' | 'subColor' | 'accentColor' | 'strokeColor') {
  form[field] = streamerBrandColor.value.toUpperCase()
  if (field === 'strokeColor' && form.strokeWidth === 0) {
    form.strokeWidth = 2
  }
  const labelMap = {
    color: '歌名颜色',
    subColor: '副文案颜色',
    accentColor: '强调色',
    strokeColor: '文字描边颜色'
  }
  message.success(`已同步主播主题色到${labelMap[field]}`)
}

function resetDefaults() {
  assignFormSilently({ ...DEFAULT_OVERLAY_CONFIG })
  message.success('已恢复默认滚动歌单配置')
}

async function copyOverlayUrl() {
  try {
    await navigator.clipboard.writeText(overlayUrl.value)
    copied.value = true
    message.success('已复制 OBS 浏览器源地址，修改样式后请记得重新粘贴到 OBS')
    if (copyTimer) clearTimeout(copyTimer)
    copyTimer = setTimeout(() => {
      copied.value = false
    }, 2000)
  } catch {
    message.error('复制失败，请手动选中地址栏复制')
  }
}

function openOverlayInNewTab() {
  window.open(overlayUrl.value, '_blank', 'noopener')
}

function openImportModal() {
  importUrlInput.value = ''
  importModalOpen.value = true
}

function confirmImportUrl() {
  const raw = importUrlInput.value.trim()
  if (!raw) {
    message.warning('请粘贴之前生成的滚动歌单链接或参数')
    return
  }
  const parsed = migrateLegacyStrokeConfig(parseOverlayConfig(raw))
  assignFormSilently(parsed)
  importModalOpen.value = false
  message.success('已从链接还原全部配置参数')
}

function triggerReshuffle() {
  marqueeRef.value?.reshuffle()
}

const previewStageClass = computed(() => {
  if (backdrop.value === 'dark-scene') return 'preview-backdrop-dark'
  if (backdrop.value === 'light-scene') return 'preview-backdrop-light'
  if (backdrop.value === 'chroma') return 'preview-backdrop-chroma'
  return 'preview-backdrop-checker'
})

// 描边从关闭(0)首次开启(>0)时自动关闭柔和阴影，避免两者叠加发脏；用户后续手动重新开启阴影时不再自动关闭
watch(
  () => form.strokeWidth,
  (next, prev) => {
    if (suppressStrokeAutoShadow) return
    if (prev === 0 && next > 0 && form.effect === 'shadow') {
      form.effect = 'none'
      shadowAutoDisabledNotice.value = true
    } else if (next === 0) {
      shadowAutoDisabledNotice.value = false
    }
  }
)

watch(
  streamerId,
  id => {
    loadDraftForStreamer(id)
    void fetchStreamerPreviewData()
  },
  { immediate: true }
)

watch(
  form,
  () => {
    saveDraftForStreamer(streamerId.value)
  },
  { deep: true }
)

onBeforeUnmount(() => {
  if (copyTimer) {
    clearTimeout(copyTimer)
    copyTimer = null
  }
})
</script>

<template>
  <div class="space-y-4">
    <!-- 顶部总览与模式切换 -->
    <section class="console-panel p-4 lg:p-5 space-y-3.5">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="min-w-0 space-y-1">
          <div class="console-eyebrow">OBS OVERLAY · BETA</div>
          <div class="flex flex-wrap items-center gap-2">
            <h1 class="text-lg font-600 a-color-text m-0">直播间滚动歌单</h1>
            <ATag color="processing" class="m-0! text-[11px]! font-600">测试版</ATag>
          </div>
          <p class="text-[13px] a-color-text-secondary m-0">
            如果本页面怎么调整都不满意也可以选择右侧的 "纯文本导出" ，直接复制歌单数据到推流软件自行调整
          </p>
        </div>

        <div class="shrink-0">
          <ASegmented :value="pageMode" :options="pageModeOptions" @change="handlePageModeChange" />
        </div>
      </div>

      <!-- 测试版说明 -->
      <AAlert
        type="info"
        showIcon
        closable
        message="当前功能为测试版（Beta），欢迎各位主播在直播间试用并反馈"
        description="如果浏览器源样式暂未满足你的需求，可随时切换到右上角「纯文本导出（OBS 文本源）」直接复制到 OBS 自带文本源 + 滚动滤镜自由微调。"
      />

      <!-- 发布状态提醒（仅浏览器源依赖线上已发布静态数据） -->
      <AAlert
        v-if="pageMode === 'browser' && !loading && publishedRev === 0"
        type="warning"
        showIcon
        closable
        message="当前歌单尚未发布，OBS 浏览器源暂时无法加载线上数据"
        description="你可以先在下方调好样式或先使用「纯文本导出」；正式添加到 OBS 浏览器源前，请先点击右上角「发布」按钮。"
      />
      <AAlert
        v-else-if="pageMode === 'browser' && !loading && isDirty"
        type="info"
        showIcon
        closable
        message="当前歌单有未发布的变更（右侧预览已展示最新曲目）"
        description="OBS 浏览器源展示的是「已发布」的歌单数据，增删歌曲后点击右上角「发布」，OBS 会在 5 分钟内自动静默同步，无需重启源。"
      />
    </section>

    <!-- 模式一：OBS 浏览器源（透明实时滚动） -->
    <template v-if="pageMode === 'browser'">
      <!-- URL 生成与操作条 -->
      <section class="console-panel p-4 space-y-2.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-xs font-600 a-color-text-secondary">OBS 浏览器源地址</span>
            <span class="text-xs font-mono a-color-text-tertiary tabular-nums">
              推荐画布 {{ recommendedSize.width }} × {{ recommendedSize.height }} px
            </span>
          </div>

          <div class="flex flex-wrap items-center gap-1.5">
            <ASegmented
              v-if="IS_DEV"
              :value="originMode"
              :options="originModeOptions"
              size="small"
              @change="handleOriginModeChange"
            />
            <AButton size="small" @click="openImportModal">
              <template #icon><ImportOutlined /></template>
              从链接导入
            </AButton>
            <AButton size="small" @click="resetDefaults">
              <template #icon><UndoOutlined /></template>
              恢复默认
            </AButton>
          </div>
        </div>

        <div class="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <AInput :value="overlayUrl" readonly class="font-mono! text-xs! flex-1" />
          <div class="flex items-center gap-2 shrink-0">
            <AButton type="primary" @click="copyOverlayUrl">
              <template #icon>
                <CheckOutlined v-if="copied" />
                <CopyOutlined v-else />
              </template>
              {{ copied ? '已复制地址' : '复制 OBS 地址' }}
            </AButton>
            <ATooltip title="在新标签页打开该链接查看真实渲染效果">
              <AButton @click="openOverlayInNewTab">
                <template #icon><ExportOutlined /></template>
                新窗口打开
              </AButton>
            </ATooltip>
          </div>
        </div>

        <div class="pt-1 border-t a-border-border-secondary">
          <AButton type="link" size="small" class="px-0! h-auto! text-xs!" @click="guideOpen = !guideOpen">
            <template #icon><QuestionCircleOutlined /></template>
            {{ guideOpen ? '收起 OBS 添加步骤' : '如何在 OBS 中添加透明滚动歌单？' }}
          </AButton>

          <ol v-if="guideOpen" class="mt-2 mb-0 pl-5 space-y-1 text-xs a-color-text-secondary leading-relaxed">
            <li>
              在 OBS「来源」面板点击
              <code>+</code>
              ，选择
              <strong>浏览器（Browser）</strong>
              ，命名如「滚动歌单」。
            </li>
            <li>
              将上方复制的地址粘贴到
              <strong>URL</strong>
              输入框，宽度填写
              <code>{{ recommendedSize.width }}</code>
              、高度填写
              <code>{{ recommendedSize.height }}</code>
              （也可按直播间布局自由调整）。
            </li>
            <li>
              页面默认背景完全透明，直接覆盖在直播画面上即可；若画面较亮看不清，建议开启「文字描边」或「整体半透底框」。
            </li>
            <li>
              <strong>注意事项</strong>
              ：样式参数全部保存在链接中，日后在后台修改颜色/速度后，需重新复制新地址替换 OBS 中的
              URL（也可点击上方「从链接导入」把旧链接贴回来继续微调）。
            </li>
          </ol>
        </div>
      </section>

      <!-- 主体双栏：左分组配置 + 右粘性实时预览 -->
      <div class="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <!-- 左侧配置区 -->
        <div class="xl:col-span-7 space-y-4 min-w-0">
          <!-- 快捷预设条 -->
          <section class="console-panel p-4 space-y-2.5">
            <div class="flex items-center justify-between gap-2">
              <span class="text-sm font-600 a-color-text">快捷风格预设</span>
              <span class="text-[11px] a-color-text-tertiary">一键套用基础风格，再在下方精细微调</span>
            </div>

            <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
              <button
                v-for="preset in OVERLAY_PRESETS"
                :key="preset.id"
                type="button"
                class="console-panel-interactive p-2.5 text-left cursor-pointer"
                @click="applyPreset(preset)"
              >
                <div class="text-xs font-600 a-color-text truncate">{{ preset.name }}</div>
                <div class="text-[11px] a-color-text-tertiary mt-0.5 leading-snug line-clamp-2">
                  {{ preset.description }}
                </div>
              </button>
            </div>
          </section>

          <!-- 分类精细配置（分组卡片化） -->
          <section class="console-panel px-4 pt-2 pb-4">
            <ATabs v-model:activeKey="activeTab">
              <!-- Tab 1：布局与滚动 -->
              <ATabPane key="layout" tab="布局与滚动">
                <div class="space-y-3.5 pt-1">
                  <!-- 组 1：方向与速度 -->
                  <div class="rounded-[6px] border a-border-border-secondary p-3.5 space-y-3.5">
                    <div class="text-xs font-600 a-color-text">滚动方向与节奏</div>

                    <ASegmented :value="form.dir" :options="dirOptions" block @change="handleDirChange" />

                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div class="space-y-1">
                        <div class="flex items-center justify-between text-xs">
                          <span class="a-color-text-secondary">滚动速度</span>
                          <span class="font-mono a-color-text-tertiary tabular-nums">{{ form.speed }} px/s</span>
                        </div>
                        <ASlider
                          v-model:value="form.speed"
                          :min="OVERLAY_LIMITS.speed.min"
                          :max="OVERLAY_LIMITS.speed.max"
                          :step="2"
                        />
                      </div>

                      <div class="space-y-1">
                        <div class="flex items-center justify-between text-xs">
                          <span class="a-color-text-secondary">歌曲间距</span>
                          <span class="font-mono a-color-text-tertiary tabular-nums">{{ form.gap }} px</span>
                        </div>
                        <ASlider
                          v-model:value="form.gap"
                          :min="OVERLAY_LIMITS.gap.min"
                          :max="OVERLAY_LIMITS.gap.max"
                          :step="2"
                        />
                      </div>
                    </div>
                  </div>

                  <!-- 组 2：列数与对齐（纵向） -->
                  <div v-if="!isHorizontal" class="rounded-[6px] border a-border-border-secondary p-3.5 space-y-3">
                    <div class="text-xs font-600 a-color-text">纵向排版</div>

                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div class="space-y-1.5">
                        <div class="text-xs a-color-text-secondary">列数</div>
                        <ASegmented :value="form.cols" :options="colsOptions" block @change="handleColsChange" />
                      </div>

                      <div class="space-y-1.5">
                        <div class="text-xs a-color-text-secondary">文字对齐</div>
                        <ASegmented :value="form.align" :options="alignOptions" block @change="handleAlignChange" />
                      </div>
                    </div>
                  </div>

                  <!-- 组 3：边距与羽化 -->
                  <div class="rounded-[6px] border a-border-border-secondary p-3.5 space-y-3">
                    <div class="text-xs font-600 a-color-text">画布边距与两端渐隐</div>

                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div class="space-y-1">
                        <div class="flex items-center justify-between text-xs">
                          <span class="a-color-text-secondary">容器内边距</span>
                          <span class="font-mono a-color-text-tertiary tabular-nums">{{ form.padding }} px</span>
                        </div>
                        <ASlider
                          v-model:value="form.padding"
                          :min="OVERLAY_LIMITS.padding.min"
                          :max="OVERLAY_LIMITS.padding.max"
                          :step="2"
                        />
                      </div>

                      <div class="space-y-1">
                        <div class="flex items-center justify-between text-xs">
                          <span class="a-color-text-secondary">两端渐隐羽化（0 关闭）</span>
                          <span class="font-mono a-color-text-tertiary tabular-nums">{{ form.fade }} px</span>
                        </div>
                        <ASlider
                          v-model:value="form.fade"
                          :min="OVERLAY_LIMITS.fade.min"
                          :max="OVERLAY_LIMITS.fade.max"
                          :step="4"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </ATabPane>

              <!-- Tab 2：字体与样式 -->
              <ATabPane key="style" tab="字体与样式">
                <div class="space-y-3.5 pt-1">
                  <!-- 组 1：字体、字号与行高 -->
                  <div class="rounded-[6px] border a-border-border-secondary p-3.5 space-y-3.5">
                    <div class="text-xs font-600 a-color-text">字体与排印</div>

                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div class="space-y-1">
                        <div class="text-xs a-color-text-secondary">预设字体</div>
                        <ASelect
                          :value="fontSelectValue"
                          :options="fontSelectOptions"
                          class="w-full"
                          @change="handleFontPresetSelect"
                        />
                      </div>

                      <div class="space-y-1">
                        <div class="text-xs a-color-text-secondary">自定义本机字体名（可选）</div>
                        <AInput
                          v-model:value="form.font"
                          placeholder="如 HarmonyOS Sans SC、方正准圆简体"
                          allowClear
                          :maxlength="OVERLAY_LIMITS.fontMaxLen"
                        />
                      </div>
                    </div>

                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div class="space-y-1">
                        <div class="flex items-center justify-between text-xs">
                          <span class="a-color-text-secondary">歌名字号</span>
                          <span class="font-mono a-color-text-tertiary tabular-nums">{{ form.size }} px</span>
                        </div>
                        <ASlider
                          v-model:value="form.size"
                          :min="OVERLAY_LIMITS.size.min"
                          :max="OVERLAY_LIMITS.size.max"
                        />
                      </div>

                      <div class="space-y-1">
                        <div class="flex items-center justify-between text-xs">
                          <span class="a-color-text-secondary">副文案 / 序号 / 标签字号</span>
                          <span class="font-mono a-color-text-tertiary tabular-nums">{{ form.subSize }} px</span>
                        </div>
                        <ASlider
                          v-model:value="form.subSize"
                          :min="OVERLAY_LIMITS.subSize.min"
                          :max="OVERLAY_LIMITS.subSize.max"
                        />
                      </div>
                    </div>

                    <p class="text-[11px] a-color-text-tertiary m-0 -mt-1.5 leading-relaxed">
                      「歌名字号」仅调整歌名本身；「副文案 / 序号 /
                      标签字号」统一控制歌手名、歌单编号、付费徽标、语种/曲风标签及固定提示文案的大小。
                    </p>

                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div class="space-y-1.5">
                        <div class="text-xs a-color-text-secondary">歌名字重</div>
                        <ASegmented :value="form.weight" :options="weightOptions" block @change="handleWeightChange" />
                      </div>

                      <div class="space-y-1">
                        <div class="flex items-center justify-between text-xs">
                          <span class="a-color-text-secondary">行高倍率</span>
                          <span class="font-mono a-color-text-tertiary tabular-nums">
                            {{ form.lineHeight.toFixed(2) }}
                          </span>
                        </div>
                        <ASlider
                          v-model:value="form.lineHeight"
                          :min="OVERLAY_LIMITS.lineHeight.min"
                          :max="OVERLAY_LIMITS.lineHeight.max"
                          :step="0.05"
                        />
                      </div>
                    </div>
                  </div>

                  <!-- 组 2：文字配色 -->
                  <div class="rounded-[6px] border a-border-border-secondary p-3.5 space-y-3">
                    <div class="text-xs font-600 a-color-text">文字配色</div>

                    <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div class="space-y-2 rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary p-2.5">
                        <div class="text-xs font-600 a-color-text-secondary">歌名颜色</div>
                        <div class="flex items-center justify-between gap-2 flex-wrap">
                          <AColorPicker
                            :value="form.color"
                            showText
                            disabledAlpha
                            :presets="TEXT_COLOR_PRESETS"
                            @change="v => handleColorUpdate('color', v)"
                          />
                          <AButton
                            size="small"
                            :autoInsertSpace="false"
                            class="text-[11px]!"
                            @click="applyStreamerBrandColor('color')"
                          >
                            <span
                              class="inline-block w-2.5 h-2.5 rounded-full mr-1 align-middle border border-black/15"
                              :style="{ backgroundColor: streamerBrandColor }"
                            />
                            同步主播主题色
                          </AButton>
                        </div>
                      </div>

                      <div class="space-y-2 rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary p-2.5">
                        <div class="text-xs font-600 a-color-text-secondary">副文案颜色（歌手/序号/标签）</div>
                        <div class="flex items-center justify-between gap-2 flex-wrap">
                          <AColorPicker
                            :value="form.subColor"
                            showText
                            disabledAlpha
                            :presets="TEXT_COLOR_PRESETS"
                            @change="v => handleColorUpdate('subColor', v)"
                          />
                          <AButton
                            size="small"
                            :autoInsertSpace="false"
                            class="text-[11px]!"
                            @click="applyStreamerBrandColor('subColor')"
                          >
                            <span
                              class="inline-block w-2.5 h-2.5 rounded-full mr-1 align-middle border border-black/15"
                              :style="{ backgroundColor: streamerBrandColor }"
                            />
                            同步主播主题色
                          </AButton>
                        </div>
                      </div>

                      <div class="space-y-2 rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary p-2.5">
                        <div class="text-xs font-600 a-color-text-secondary">强调色（付费徽标/提示点）</div>
                        <div class="flex items-center justify-between gap-2 flex-wrap">
                          <AColorPicker
                            :value="form.accentColor"
                            showText
                            disabledAlpha
                            :presets="ACCENT_COLOR_PRESETS"
                            @change="v => handleColorUpdate('accentColor', v)"
                          />
                          <AButton
                            size="small"
                            :autoInsertSpace="false"
                            class="text-[11px]!"
                            @click="applyStreamerBrandColor('accentColor')"
                          >
                            <span
                              class="inline-block w-2.5 h-2.5 rounded-full mr-1 align-middle border border-black/15"
                              :style="{ backgroundColor: streamerBrandColor }"
                            />
                            同步主播主题色
                          </AButton>
                        </div>
                      </div>
                    </div>
                  </div>

                  <!-- 组 3：文字描边与阴影 -->
                  <div class="rounded-[6px] border a-border-border-secondary p-3.5 space-y-3.5">
                    <div class="flex items-center justify-between gap-2">
                      <span class="text-xs font-600 a-color-text">文字描边与阴影</span>
                      <span class="text-[11px] a-color-text-tertiary">
                        开启描边时会自动关闭一次柔和阴影，避免叠加显脏
                      </span>
                    </div>

                    <!-- 描边 -->
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-center">
                      <div class="space-y-1">
                        <div class="flex items-center justify-between text-xs">
                          <span class="a-color-text-secondary">描边粗细（0 关闭）</span>
                          <span class="font-mono a-color-text-tertiary tabular-nums">
                            {{ form.strokeWidth > 0 ? `${form.strokeWidth} px` : '已关闭' }}
                          </span>
                        </div>
                        <ASlider
                          v-model:value="form.strokeWidth"
                          :min="OVERLAY_LIMITS.strokeWidth.min"
                          :max="OVERLAY_LIMITS.strokeWidth.max"
                          :step="0.5"
                        />
                      </div>

                      <div
                        class="space-y-1.5 rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary p-2.5"
                      >
                        <div class="text-xs font-600 a-color-text-secondary">描边颜色</div>
                        <div class="flex items-center justify-between gap-2 flex-wrap">
                          <AColorPicker
                            :value="form.strokeColor"
                            showText
                            disabledAlpha
                            :presets="STROKE_COLOR_PRESETS"
                            @change="v => handleColorUpdate('strokeColor', v)"
                          />
                          <AButton
                            size="small"
                            :autoInsertSpace="false"
                            class="text-[11px]!"
                            @click="applyStreamerBrandColor('strokeColor')"
                          >
                            <span
                              class="inline-block w-2.5 h-2.5 rounded-full mr-1 align-middle border border-black/15"
                              :style="{ backgroundColor: streamerBrandColor }"
                            />
                            同步主播主题色
                          </AButton>
                        </div>
                      </div>
                    </div>

                    <div
                      v-if="shadowAutoDisabledNotice"
                      class="rounded-[4px] border a-border-border-secondary a-bg-fill-quaternary px-2.5 py-1.5 text-[11px] a-color-text-secondary"
                    >
                      已为你自动关闭柔和阴影，避免描边与阴影叠加显得浑浊；如确需两者同时生效，可在下方手动重新开启「柔和阴影」。
                    </div>

                    <!-- 阴影 -->
                    <div class="space-y-2.5 pt-1 border-t a-border-border-secondary">
                      <div class="flex items-center justify-between gap-3">
                        <span class="text-xs a-color-text-secondary shrink-0">文字柔和阴影</span>
                        <ASegmented
                          :value="form.effect === 'shadow' ? 'shadow' : 'none'"
                          :options="effectOptions"
                          size="small"
                          @change="handleEffectChange"
                        />
                      </div>

                      <div v-if="form.effect === 'shadow'" class="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
                        <div class="space-y-1">
                          <div class="text-xs a-color-text-secondary">阴影颜色</div>
                          <AColorPicker
                            :value="form.effectColor"
                            showText
                            disabledAlpha
                            :presets="BG_COLOR_PRESETS"
                            @change="v => handleColorUpdate('effectColor', v)"
                          />
                        </div>

                        <div class="space-y-1">
                          <div class="flex items-center justify-between text-xs">
                            <span class="a-color-text-secondary">阴影强度</span>
                            <span class="font-mono a-color-text-tertiary tabular-nums">{{ form.effectSize }} px</span>
                          </div>
                          <ASlider
                            v-model:value="form.effectSize"
                            :min="OVERLAY_LIMITS.effectSize.min"
                            :max="OVERLAY_LIMITS.effectSize.max"
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  <!-- 组 4：背景底板 -->
                  <div class="rounded-[6px] border a-border-border-secondary p-3.5 space-y-3">
                    <div class="text-xs font-600 a-color-text">背景表面</div>

                    <ASegmented :value="form.bgMode" :options="bgModeOptions" block @change="handleBgModeChange" />

                    <div
                      v-if="form.bgMode !== 'transparent'"
                      class="grid grid-cols-1 sm:grid-cols-3 gap-4 items-center"
                    >
                      <div class="space-y-1">
                        <div class="text-xs a-color-text-secondary">底板颜色</div>
                        <AColorPicker
                          :value="form.bgColor"
                          showText
                          disabledAlpha
                          :presets="BG_COLOR_PRESETS"
                          @change="v => handleColorUpdate('bgColor', v)"
                        />
                      </div>

                      <div class="space-y-1">
                        <div class="flex items-center justify-between text-xs">
                          <span class="a-color-text-secondary">不透明度</span>
                          <span class="font-mono a-color-text-tertiary tabular-nums">{{ form.bgOpacity }}%</span>
                        </div>
                        <ASlider
                          v-model:value="form.bgOpacity"
                          :min="OVERLAY_LIMITS.bgOpacity.min"
                          :max="OVERLAY_LIMITS.bgOpacity.max"
                          :step="5"
                        />
                      </div>

                      <div class="space-y-1">
                        <div class="flex items-center justify-between text-xs">
                          <span class="a-color-text-secondary">圆角</span>
                          <span class="font-mono a-color-text-tertiary tabular-nums">{{ form.radius }} px</span>
                        </div>
                        <ASlider
                          v-model:value="form.radius"
                          :min="OVERLAY_LIMITS.radius.min"
                          :max="OVERLAY_LIMITS.radius.max"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </ATabPane>

              <!-- Tab 3：内容与筛选 -->
              <ATabPane key="content" tab="内容与筛选">
                <div class="space-y-3.5 pt-1">
                  <!-- 组 1：展示字段 -->
                  <div class="rounded-[6px] border a-border-border-secondary p-3.5 space-y-2.5">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <span class="text-xs font-600 a-color-text">每首歌显示的信息</span>
                      <span class="text-[11px] a-color-text-tertiary">歌名始终展示，默认仅额外开启付费徽标</span>
                    </div>

                    <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      <label
                        class="flex items-center justify-between gap-2 px-3 py-2 rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary cursor-pointer"
                      >
                        <span class="text-xs a-color-text">付费 / SC 徽标</span>
                        <ASwitch size="small" :checked="form.showPaid" @change="v => (form.showPaid = Boolean(v))" />
                      </label>

                      <label
                        class="flex items-center justify-between gap-2 px-3 py-2 rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary cursor-pointer"
                      >
                        <span class="text-xs a-color-text">歌手名称</span>
                        <ASwitch
                          size="small"
                          :checked="form.showSinger"
                          @change="v => (form.showSinger = Boolean(v))"
                        />
                      </label>

                      <label
                        class="flex items-center justify-between gap-2 px-3 py-2 rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary cursor-pointer"
                      >
                        <span class="text-xs a-color-text">歌单序号</span>
                        <ASwitch size="small" :checked="form.showIndex" @change="v => (form.showIndex = Boolean(v))" />
                      </label>

                      <label
                        class="flex items-center justify-between gap-2 px-3 py-2 rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary cursor-pointer"
                      >
                        <span class="text-xs a-color-text">语种标签</span>
                        <ASwitch size="small" :checked="form.showLang" @change="v => (form.showLang = Boolean(v))" />
                      </label>

                      <label
                        class="flex items-center justify-between gap-2 px-3 py-2 rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary cursor-pointer"
                      >
                        <span class="text-xs a-color-text">曲风标签</span>
                        <ASwitch size="small" :checked="form.showGenre" @change="v => (form.showGenre = Boolean(v))" />
                      </label>

                      <label
                        class="flex items-center justify-between gap-2 px-3 py-2 rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary cursor-pointer"
                      >
                        <span class="text-xs a-color-text">随机打乱顺序</span>
                        <ASwitch size="small" :checked="form.shuffle" @change="v => (form.shuffle = Boolean(v))" />
                      </label>
                    </div>
                  </div>

                  <!-- 组 2：固定引导文案 -->
                  <div class="rounded-[6px] border a-border-border-secondary p-3.5 space-y-2.5">
                    <div class="text-xs font-600 a-color-text">固定提示文案（可选 · 不随歌单滚走）</div>

                    <AInput
                      v-model:value="form.header"
                      placeholder="留空不显示；例如：点歌发送：点歌 歌名"
                      allowClear
                      :maxlength="OVERLAY_LIMITS.headerMaxLen"
                      showCount
                    />

                    <div class="flex flex-wrap items-center gap-1.5">
                      <span class="text-[11px] a-color-text-tertiary">快速填入：</span>
                      <AButton
                        v-for="tpl in HEADER_TEMPLATES"
                        :key="tpl"
                        size="small"
                        :autoInsertSpace="false"
                        @click="form.header = tpl"
                      >
                        {{ tpl }}
                      </AButton>
                    </div>

                    <div class="flex items-center justify-between gap-3 pt-1">
                      <span class="text-xs a-color-text-secondary shrink-0">提示文案位置</span>
                      <ASegmented
                        :value="form.headerPos"
                        :options="headerPosOptions"
                        size="small"
                        @change="handleHeaderPosChange"
                      />
                    </div>
                  </div>

                  <!-- 组 3：歌曲筛选 -->
                  <div class="rounded-[6px] border a-border-border-secondary p-3.5 space-y-3">
                    <div class="text-xs font-600 a-color-text">曲目筛选</div>

                    <ASegmented
                      :value="form.paidFilter"
                      :options="paidFilterOptions"
                      block
                      @change="handlePaidFilterChange"
                    />

                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div class="space-y-1">
                        <div class="text-xs a-color-text-secondary">仅展示指定语种（可选）</div>
                        <ASelect
                          :value="form.lang || undefined"
                          :options="availableLangs"
                          placeholder="全部语种"
                          allowClear
                          showSearch
                          class="w-full"
                          @change="v => (form.lang = typeof v === 'string' ? v : '')"
                        />
                      </div>

                      <div class="space-y-1">
                        <div class="text-xs a-color-text-secondary">仅展示指定曲风（可选）</div>
                        <ASelect
                          :value="form.genre || undefined"
                          :options="availableGenres"
                          placeholder="全部曲风"
                          allowClear
                          showSearch
                          class="w-full"
                          @change="v => (form.genre = typeof v === 'string' ? v : '')"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </ATabPane>
            </ATabs>
          </section>
        </div>

        <!-- 右侧粘性实时预览 -->
        <aside class="xl:col-span-5 xl:sticky xl:top-20 space-y-3 min-w-0">
          <section class="console-panel p-4 space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2 min-w-0">
                <span class="text-sm font-600 a-color-text">实时透明预览</span>
                <ATag :color="matchedSongCount > 0 ? 'processing' : 'warning'" class="m-0! tabular-nums">
                  {{ matchedSongCount }} 首参与滚动
                </ATag>
                <ATag v-if="usingSampleSongs" color="default" class="m-0!">示例歌单</ATag>
              </div>

              <div class="flex items-center gap-1.5 shrink-0">
                <ATooltip v-if="form.shuffle" title="重新随机排序预览">
                  <AButton size="small" @click="triggerReshuffle">
                    <template #icon><ReloadOutlined /></template>
                  </AButton>
                </ATooltip>
                <AButton size="small" @click="previewPaused = !previewPaused">
                  <template #icon>
                    <PlayCircleOutlined v-if="previewPaused" />
                    <PauseCircleOutlined v-else />
                  </template>
                  {{ previewPaused ? '继续' : '暂停' }}
                </AButton>
              </div>
            </div>

            <ASegmented
              :value="backdrop"
              :options="backdropOptions"
              size="small"
              block
              @change="handleBackdropChange"
            />

            <!-- 预览舞台：按滚动方向自动切换侧栏 / 横条比例 -->
            <div
              class="rounded-[8px] border a-border-border overflow-hidden relative flex items-center justify-center p-3"
              :class="[previewStageClass, isHorizontal ? 'h-220px' : 'h-540px']"
            >
              <!-- 横向模式模拟直播间底部条，纵向模式模拟侧边栏容器 -->
              <div
                class="relative overflow-hidden transition-[width,height] duration-200"
                :class="
                  isHorizontal
                    ? form.header && form.headerPos === 'bottom'
                      ? 'w-full h-120px'
                      : 'w-full h-84px'
                    : 'w-full h-full'
                "
                :style="!isHorizontal && form.cols === 1 ? { maxWidth: '380px' } : undefined"
              >
                <ViewerOverlayMarquee
                  ref="marqueeRef"
                  :songs="previewSongs"
                  :config="form"
                  :paused="previewPaused"
                  :emptyFieldText="streamerMeta?.emptyFieldText"
                />
              </div>

              <!-- 舞台底角尺寸标记 -->
              <div
                class="absolute right-2 bottom-2 px-2 py-0.5 rounded-[4px] text-[10px] font-mono bg-black/55 text-white/90 pointer-events-none"
              >
                OBS 推荐 {{ recommendedSize.width }}×{{ recommendedSize.height }}
              </div>
            </div>

            <p class="text-[11px] a-color-text-tertiary m-0 leading-relaxed">
              预览与真实 OBS
              页面共用同一套虚拟循环渲染引擎，千首级歌单亦可低占用流畅运行；切换上方底图可提前检查在深/浅直播画面下的可读性。
            </p>
          </section>
        </aside>
      </div>
    </template>

    <!-- 模式二：独立的纯文本导出工作区（完全不与浏览器源预览联动） -->
    <OverlayPlainTextPanel
      v-else
      :songs="previewSongs"
      :usingSampleSongs="usingSampleSongs"
      :emptyFieldText="streamerMeta?.emptyFieldText"
    />

    <!-- 从已有链接导入配置弹窗 -->
    <AModal
      v-model:open="importModalOpen"
      title="从已有滚动歌单链接导入配置"
      okText="解析并导入"
      cancelText="取消"
      @ok="confirmImportUrl"
    >
      <div class="space-y-3 py-2">
        <p class="text-xs a-color-text-secondary m-0">
          把之前复制到 OBS 浏览器源中的完整链接（或
          <code>?</code>
          后面的参数部分）粘贴到下方，即可还原所有配置继续修改。
        </p>
        <ATextarea
          v-model:value="importUrlInput"
          :rows="4"
          placeholder="例如：https://vupsong.com/shio/overlay?speed=44&stroke=2&strokeColor=%231F2937"
        />
      </div>
    </AModal>
  </div>
</template>

<style scoped>
/* 透明棋盘格：模拟 OBS 透明底图层 */
.preview-backdrop-checker {
  background-color: #2b2f38;
  background-image:
    linear-gradient(45deg, #3a404d 25%, transparent 25%), linear-gradient(-45deg, #3a404d 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, #3a404d 75%), linear-gradient(-45deg, transparent 75%, #3a404d 75%);
  background-size: 16px 16px;
  background-position:
    0 0,
    0 8px,
    8px -8px,
    -8px 0;
}

.preview-backdrop-dark {
  background-color: #111827;
  background-image:
    linear-gradient(to right, rgba(255, 255, 255, 0.04) 1px, transparent 1px),
    linear-gradient(to bottom, rgba(255, 255, 255, 0.04) 1px, transparent 1px);
  background-size: 24px 24px;
}

.preview-backdrop-light {
  background-color: #e2e8f0;
  background-image:
    linear-gradient(to right, rgba(15, 23, 42, 0.06) 1px, transparent 1px),
    linear-gradient(to bottom, rgba(15, 23, 42, 0.06) 1px, transparent 1px);
  background-size: 24px 24px;
}

.preview-backdrop-chroma {
  background-color: #00b140;
}
</style>
