<script setup lang="ts">
import { useElementSize, useWindowScroll, useWindowSize } from '@vueuse/core'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { computeViewerTheme } from './theme'
import {
  formatViewerOrder,
  isPaidSong,
  resolveAvatarLink,
  songLangs,
  songTags,
  type ViewerFilterTag,
  type ViewerMeta,
  type ViewerSong
} from './types'
import ViewerAvatar from './ViewerAvatar.vue'
import ViewerSongCard from './ViewerSongCard.vue'

const props = withDefaults(
  defineProps<{
    streamerId: string
    meta: ViewerMeta
    songs: ViewerSong[]
    dark: boolean
    themeModeLabel?: string
    /** 控制是否显示二维码入口按钮（后台预览可隐藏） */
    showQrExport?: boolean
    /** 预览模式：强制以手机宽度（如 390px）或自适应渲染 */
    forceMobilePreview?: boolean
  }>(),
  {
    themeModeLabel: '切换明暗主题',
    showQrExport: true,
    forceMobilePreview: false
  }
)

const emit = defineEmits<{
  cycleTheme: []
  openQr: []
}>()

/* ---------- 虚拟滚动常量（严格同步 ViewerSongCard 高度 90px + 间距 16px，宽屏紧凑排布 4~5 列） ---------- */
const CARD_H = 90
const GAP = 16
const ROW_H = CARD_H + GAP
const CARD_MIN_W = 240
const MOBILE_MAX_W = 640
const DEFAULT_MOBILE_COLS = 1
const MOBILE_COLS_KEY = 'songlist:mobileCols:'
const OVERSCAN = 3
const MOBILE_BAR_TOP = 56

const themeComputed = computed(() => computeViewerTheme(props.meta.theme, props.dark, props.meta.themeForced))
const avatarLink = computed(() => resolveAvatarLink(props.meta))

const desktopBgUrl = computed(() => props.meta.bg?.desktop?.trim() || props.meta.bg?.mobile?.trim() || '')
const mobileBgUrl = computed(() => props.meta.bg?.mobile?.trim() || props.meta.bg?.desktop?.trim() || '')
const hasBg = computed(() => Boolean(desktopBgUrl.value || mobileBgUrl.value))

/** 规范化更新日期（兼容静态 JSON YYYY-MM-DD 与 Eden 自动反序列化的 Date 对象） */
function formatUpdatedDate(raw: unknown): string {
  if (!raw) return ''
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const y = raw.getFullYear()
    const m = String(raw.getMonth() + 1).padStart(2, '0')
    const d = String(raw.getDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
  }
  const s = String(raw).trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
  const parsed = new Date(s)
  if (!Number.isNaN(parsed.getTime())) {
    const y = parsed.getFullYear()
    const m = String(parsed.getMonth() + 1).padStart(2, '0')
    const d = String(parsed.getDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
  }
  return s
}

const updatedAt = computed(() => formatUpdatedDate(props.meta.songsUpdatedAt))
const dataMeta = computed(() => (updatedAt.value ? `更新于 ${updatedAt.value} · ` : '') + `共 ${props.songs.length} 首`)

/* ---------- 搜索、标签筛选与打乱顺序 ---------- */
const keyword = ref('')
const selectedTag = ref<{ kind: ViewerFilterTag['kind']; name: string } | null>(null)
const shuffled = ref(false)
const randomRank = ref(new Map<number, number>())
const shuffling = ref(false)
let shuffleTimer: ReturnType<typeof setTimeout> | undefined

const highlightId = ref<number | null>(null)
const copiedId = ref<number | null>(null)
let copiedTimer: ReturnType<typeof setTimeout> | undefined

interface ToastItem {
  id: number
  text: string
  type: 'success' | 'error'
}
const toasts = ref<ToastItem[]>([])
let toastSeq = 0

function showToast(text: string, type: 'success' | 'error' = 'success') {
  const id = ++toastSeq
  toasts.value = [...toasts.value.slice(-2), { id, text, type }]
  setTimeout(() => {
    toasts.value = toasts.value.filter(t => t.id !== id)
  }, 2400)
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    /* 降级 execCommand */
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

function countBy(get: (s: ViewerSong) => string | string[]): Array<[string, number]> {
  const counter = new Map<string, number>()
  for (const song of props.songs) {
    const keys = get(song)
    for (const key of Array.isArray(keys) ? keys : [keys]) {
      counter.set(key, (counter.get(key) ?? 0) + 1)
    }
  }
  return [...counter.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hans-CN'))
}

const languages = computed(() => countBy(s => songLangs(s)).filter(([name]) => name && name !== '未知'))
const genres = computed(() => countBy(s => songTags(s)).filter(([name]) => name && name !== '未知'))
const genreCounts = computed(() => new Map(genres.value))

const paidCount = computed(() => props.songs.filter(isPaidSong).length)

const tags = computed<ViewerFilterTag[]>(() => {
  const langNames = new Set(languages.value.map(([name]) => name))
  return [
    ...languages.value.map(([name, count]) => ({ name, count, kind: 'language' as const })),
    // 若曲风中重复出现与语种同名的标签（如「粤语」），避免侧栏出现两枚重复胶囊
    ...genres.value
      .filter(([name]) => !langNames.has(name))
      .map(([name, count]) => ({ name, count, kind: 'genre' as const })),
    ...(paidCount.value > 0
      ? [
          { name: '付费', count: paidCount.value, kind: 'paid' as const },
          { name: '免费', count: props.songs.length - paidCount.value, kind: 'free' as const }
        ]
      : [])
  ]
})

function matchKeyword(song: ViewerSong, kw: string): boolean {
  return song.title.toLowerCase().includes(kw) || song.singer.toLowerCase().includes(kw)
}

const ordered = computed(() => {
  const sel = selectedTag.value
  const byTag = props.songs.filter(song => {
    if (!sel) return true
    if (sel.kind === 'language') return songLangs(song).includes(sel.name)
    if (sel.kind === 'genre') return songTags(song).includes(sel.name)
    if (sel.kind === 'paid') return isPaidSong(song)
    return !isPaidSong(song)
  })
  return shuffled.value
    ? [...byTag].sort((a, b) => (randomRank.value.get(a.id) ?? 0) - (randomRank.value.get(b.id) ?? 0))
    : byTag
})

const numberById = computed(() => new Map(ordered.value.map((song, i) => [song.id, i + 1])))

const filtered = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  if (!kw) return ordered.value
  if (/^\d{1,4}$/.test(kw)) {
    const no = Number(kw)
    return ordered.value.filter((song, i) => i + 1 === no || matchKeyword(song, kw))
  }
  return ordered.value.filter(song => matchKeyword(song, kw))
})

const hasActiveFilters = computed(() => keyword.value.trim() !== '' || selectedTag.value !== null)

function toggleTag(kind: ViewerFilterTag['kind'], name: string) {
  const cur = selectedTag.value
  selectedTag.value = cur && cur.kind === kind && cur.name === name ? null : { kind, name }
}

function clearFilters() {
  keyword.value = ''
  selectedTag.value = null
}

function shuffle() {
  const ids = props.songs.map(s => s.id)
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[ids[i], ids[j]] = [ids[j]!, ids[i]!]
  }
  randomRank.value = new Map(ids.map((id, idx) => [id, idx]))
  shuffled.value = true
  window.scrollTo(0, 0)
  shuffling.value = true
  clearTimeout(shuffleTimer)
  shuffleTimer = setTimeout(() => {
    shuffling.value = false
  }, 850)
}

async function orderSong(song: ViewerSong) {
  const text = formatViewerOrder(song, props.meta)
  const ok = await copyText(text)
  showToast(ok ? `已复制：${text}` : '复制失败，请手动复制', ok ? 'success' : 'error')
  if (ok) {
    copiedId.value = song.id
    clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => {
      if (copiedId.value === song.id) copiedId.value = null
    }, 1500)
  }
}

async function randomPick() {
  const pool = filtered.value
  if (!pool.length) {
    showToast('当前筛选条件下没有歌曲', 'error')
    return
  }
  const song = pool[Math.floor(Math.random() * pool.length)]!
  const ok = await copyText(formatViewerOrder(song, props.meta))
  showToast(ok ? `随机选中《${song.title}》，口令已复制` : '复制失败，请手动复制', ok ? 'success' : 'error')
  highlightId.value = song.id
  setTimeout(() => {
    if (highlightId.value === song.id) highlightId.value = null
  }, 4000)
}

/* ---------- 窗口级虚拟滚动与列数控制 ---------- */
const mainEl = ref<HTMLElement | null>(null)
const gridRef = ref<HTMLElement | null>(null)
const { width: mainW } = useElementSize(mainEl)
const { y: scrollY } = useWindowScroll()
const { height: winH } = useWindowSize()

const mobileColsOverride = ref<1 | 2 | null>(null)
const mobileColsKey = () => `${MOBILE_COLS_KEY}${props.streamerId}`

function readMobileColsOverride() {
  try {
    const raw = localStorage.getItem(mobileColsKey())
    mobileColsOverride.value = raw === '1' || raw === '2' ? (Number(raw) as 1 | 2) : null
  } catch {
    mobileColsOverride.value = null
  }
}
watch(() => props.streamerId, readMobileColsOverride, { immediate: true })

const configuredMobileCols = computed<1 | 2>(() => (props.meta.mobileCols === 2 ? 2 : DEFAULT_MOBILE_COLS))
const mobileCols = computed<1 | 2>(() => mobileColsOverride.value ?? configuredMobileCols.value)
const isNarrow = computed(() => props.forceMobilePreview || (mainW.value > 0 && mainW.value < MOBILE_MAX_W))

const cols = computed(() => {
  if (props.forceMobilePreview) return mobileCols.value
  const w = mainW.value
  if (!w) return 3
  if (w < MOBILE_MAX_W) return mobileCols.value
  return Math.min(5, Math.max(1, Math.floor((w + GAP) / (CARD_MIN_W + GAP))))
})

const cardW = computed(() => {
  const w = mainW.value
  if (!w) return 0
  return (w - (cols.value - 1) * GAP) / cols.value
})

const rows = computed(() => {
  const list = filtered.value
  const out: ViewerSong[][] = []
  for (let i = 0; i < list.length; i += cols.value) {
    out.push(list.slice(i, i + cols.value))
  }
  return out
})

let colsMorphAnims: Animation[] = []
function morphCardWidths(from: number, to: number) {
  colsMorphAnims.forEach(a => a.cancel())
  colsMorphAnims = []
  const grid = gridRef.value
  if (!grid || !from || !to || from === to) return
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const cards = [...grid.querySelectorAll<HTMLElement>('.vsc-card')]
  if (!cards.length) return
  grid.style.overflow = 'hidden'
  colsMorphAnims = cards.map(el =>
    el.animate([{ width: `${from}px` }, { width: `${to}px` }], {
      duration: 280,
      easing: 'cubic-bezier(0.215, 0.61, 0.355, 1)'
    })
  )
  Promise.allSettled(colsMorphAnims.map(a => a.finished)).then(() => {
    grid.style.overflow = ''
  })
}

async function toggleMobileCols() {
  const grid = gridRef.value
  const gridTop = grid ? grid.getBoundingClientRect().top + scrollY.value : 0
  const rel = Math.max(0, scrollY.value - gridTop)
  const firstSongIndex = rel > 0 ? Math.floor(rel / ROW_H) * cols.value : -1
  const prevCardW = cardW.value

  const next: 1 | 2 = mobileCols.value === 2 ? 1 : 2
  const followConfig = next === configuredMobileCols.value
  mobileColsOverride.value = followConfig ? null : next
  try {
    const key = mobileColsKey()
    if (followConfig) localStorage.removeItem(key)
    else localStorage.setItem(key, String(next))
  } catch {
    /* 忽略 */
  }
  showToast(`已切换为${next === 2 ? '双列' : '单列'}视图`, 'success')

  await nextTick()
  if (grid && firstSongIndex >= 0) {
    window.scrollTo({ top: gridTop + Math.floor(firstSongIndex / cols.value) * ROW_H })
  }
  morphCardWidths(prevCardW, cardW.value)
}

const firstVisible = computed(() => {
  void rows.value.length
  void cols.value
  void scrollY.value
  const el = gridRef.value
  if (!el) return 0
  const scrolled = -el.getBoundingClientRect().top
  const raw = Math.floor(scrolled / ROW_H) - OVERSCAN
  return Math.max(0, Math.min(raw, Math.max(0, rows.value.length - 1)))
})

const visibleRows = computed(() => {
  const count = Math.ceil(winH.value / ROW_H) + OVERSCAN * 2 + 1
  return rows.value.slice(firstVisible.value, firstVisible.value + count)
})

const showBackTop = computed(() => scrollY.value > winH.value * 0.6)

/* ---------- 窄屏标签折叠与吸顶紧凑条（含平滑 max-height 展开动画与吸顶向下箭头） ---------- */
const MOBILE_COLLAPSED_H = 106 // 3 行标签(30px×3 + 间距 8px×2)
const mobileTagsExpanded = ref(false)
const mobileTagsOverflow = ref(false)
const mobileTagsContentH = ref(MOBILE_COLLAPSED_H)
const mobileTagListRef = ref<HTMLElement | null>(null)

const stickyTagsExpanded = ref(false)
const stickyTagsOverflow = ref(false)
const stickyTagsRef = ref<HTMLElement | null>(null)
const stickyRowH = ref(30)
const stickyAnimTimers: ReturnType<typeof setTimeout>[] = []

const mobilePanelRef = ref<HTMLElement | null>(null)
const lastScrollY = ref(0)
const scrollingUp = ref(false)
const searchInputRef = ref<HTMLInputElement | null>(null)

function checkMobileTagsOverflow() {
  const el = mobileTagListRef.value
  if (!el) return
  mobileTagsContentH.value = el.scrollHeight
  mobileTagsOverflow.value = mobileTagsContentH.value > MOBILE_COLLAPSED_H + 1
}

function checkStickyOverflow() {
  const el = stickyTagsRef.value
  if (!el || stickyTagsExpanded.value) return
  const h = el.getBoundingClientRect().height
  if (h > 0) stickyRowH.value = h
  stickyTagsOverflow.value = el.scrollWidth > el.clientWidth + 1
}

async function toggleStickyExpand() {
  const el = stickyTagsRef.value
  if (!el) return
  stickyAnimTimers.forEach(clearTimeout)
  stickyAnimTimers.length = 0

  if (!stickyTagsExpanded.value) {
    // 展开：锁在单行高 → 切换换行布局 → 实测目标高度后平滑放开
    stickyTagsExpanded.value = true
    el.style.maxHeight = `${stickyRowH.value}px`
    await nextTick()
    const target = el.scrollHeight
    requestAnimationFrame(() => {
      el.style.maxHeight = `${target}px`
    })
    stickyAnimTimers.push(
      setTimeout(() => {
        el.style.maxHeight = ''
      }, 340)
    )
  } else {
    // 收起：从换行总高过渡回单行高，动画结束后恢复单行横向滚动
    el.style.maxHeight = `${el.scrollHeight}px`
    await nextTick()
    requestAnimationFrame(() => {
      el.style.maxHeight = `${stickyRowH.value}px`
    })
    stickyAnimTimers.push(
      setTimeout(async () => {
        stickyTagsExpanded.value = false
        el.style.maxHeight = ''
        await nextTick()
        checkStickyOverflow()
      }, 320)
    )
  }
}

watch(scrollY, y => {
  const delta = y - lastScrollY.value
  if (Math.abs(delta) > 2) scrollingUp.value = delta < 0
  lastScrollY.value = y
})

watch(selectedTag, val => {
  if (val) mobileTagsExpanded.value = true
})

const mobilePanelOutOfView = computed(() => {
  void scrollY.value
  const el = mobilePanelRef.value
  return el ? el.getBoundingClientRect().bottom < MOBILE_BAR_TOP : false
})

const showMobileBar = computed(() => mobilePanelOutOfView.value && scrollingUp.value)

watch(showMobileBar, async visible => {
  if (visible) {
    await nextTick()
    checkStickyOverflow()
  } else {
    stickyAnimTimers.forEach(clearTimeout)
    stickyAnimTimers.length = 0
    stickyTagsExpanded.value = false
  }
})

watch(
  [tags, () => props.forceMobilePreview],
  async () => {
    await nextTick()
    checkMobileTagsOverflow()
    checkStickyOverflow()
  },
  { deep: true }
)

function handleResizeOverflow() {
  checkMobileTagsOverflow()
  checkStickyOverflow()
}

function backToTop() {
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

function handleKeydown(e: KeyboardEvent) {
  if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    const tag = (e.target as HTMLElement | null)?.tagName
    if (tag !== 'INPUT' && tag !== 'TEXTAREA') {
      e.preventDefault()
      searchInputRef.value?.focus()
    }
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown)
  window.addEventListener('resize', handleResizeOverflow, { passive: true })
  nextTick(() => {
    checkMobileTagsOverflow()
    checkStickyOverflow()
  })
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown)
  window.removeEventListener('resize', handleResizeOverflow)
  clearTimeout(shuffleTimer)
  clearTimeout(copiedTimer)
  stickyAnimTimers.forEach(clearTimeout)
  colsMorphAnims.forEach(a => a.cancel())
})
</script>

<template>
  <div
    class="vp-root"
    :class="{ 'vp-force-mobile': forceMobilePreview, 'vp-has-bg': hasBg }"
    :style="themeComputed.vars"
  >
    <!-- 固定背景层（宽屏 / 窄屏独立生效，缺一端时平滑回退；无壁纸时渲染柔和主题氛围光晕） -->
    <div class="vp-bg-layer" aria-hidden="true">
      <img v-if="mobileBgUrl" :src="mobileBgUrl" class="vp-bg-img vp-bg-mobile" alt="" />
      <img v-if="desktopBgUrl" :src="desktopBgUrl" class="vp-bg-img vp-bg-desktop" alt="" />
      <div v-if="hasBg" class="vp-bg-scrim" />
      <div v-else class="vp-ambient-glow" />
    </div>

    <slot name="top-banner" />

    <!-- 移动端吸顶头栏 -->
    <header class="vp-mobile-header">
      <div class="vp-mobile-header-inner">
        <div class="vp-mobile-id">
          <component
            :is="avatarLink ? 'a' : 'div'"
            :href="avatarLink?.href"
            :target="avatarLink ? '_blank' : undefined"
            :rel="avatarLink ? 'noopener noreferrer' : undefined"
            :title="avatarLink ? `前往${avatarLink.label}` : undefined"
            class="vp-mobile-avatar-link"
          >
            <ViewerAvatar
              :uid="meta.uid"
              :avatar="meta.avatar"
              :avatar-manual="meta.avatarManual"
              :size="30"
              spinning
            />
          </component>
          <div class="vp-mobile-titles">
            <h1 class="vp-mobile-title">{{ meta.title }}</h1>
            <p v-if="meta.subtitle" class="vp-mobile-sub">{{ meta.subtitle }}</p>
          </div>
          <span class="vp-mobile-count">{{ songs.length }} 首</span>
        </div>

        <div class="vp-mobile-actions">
          <button
            v-if="isNarrow"
            type="button"
            class="vp-icon-btn"
            :title="mobileCols === 2 ? '切换为单列' : '切换为双列'"
            @click="toggleMobileCols"
          >
            <svg viewBox="0 0 24 24" class="vp-svg" fill="none" stroke="currentColor" stroke-width="2">
              <template v-if="mobileCols === 2">
                <rect x="3" y="4" width="7" height="7" rx="1.5" />
                <rect x="14" y="4" width="7" height="7" rx="1.5" />
                <rect x="3" y="13" width="7" height="7" rx="1.5" />
                <rect x="14" y="13" width="7" height="7" rx="1.5" />
              </template>
              <template v-else>
                <line x1="4" y1="7" x2="20" y2="7" />
                <line x1="4" y1="12" x2="20" y2="12" />
                <line x1="4" y1="17" x2="20" y2="17" />
              </template>
            </svg>
          </button>

          <button type="button" class="vp-icon-btn" :title="themeModeLabel" @click="emit('cycleTheme')">
            <svg viewBox="0 0 24 24" class="vp-svg" fill="none" stroke="currentColor" stroke-width="2">
              <path v-if="dark" d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              <template v-else>
                <circle cx="12" cy="12" r="4" />
                <path
                  d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"
                />
              </template>
            </svg>
          </button>
        </div>
      </div>
    </header>

    <!-- 移动端向上滚动吸顶紧凑筛选条 -->
    <Transition name="vp-slide">
      <div v-if="showMobileBar" class="vp-mobile-sticky-bar">
        <div class="vp-search-wrap vp-search-compact">
          <svg viewBox="0 0 24 24" class="vp-search-ico" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="11" cy="11" r="7" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <input v-model="keyword" type="search" class="vp-search-input" placeholder="搜索歌名、歌手、编号..." />
        </div>
        <!-- 吸顶标签行：收起态横向滑动，溢出时右侧显示向下箭头，点击平滑换行展开全部 -->
        <div v-if="tags.length > 0" class="vp-sticky-tags-row">
          <div class="vp-sticky-tags-wrap">
            <div
              ref="stickyTagsRef"
              class="vp-sticky-tags"
              :class="stickyTagsExpanded ? 'vp-sticky-tags-expanded' : 'vp-sticky-tags-collapsed'"
            >
              <button
                v-for="t in tags"
                :key="`st-${t.kind}-${t.name}`"
                type="button"
                class="vp-pill vp-pill-sm"
                :class="{ 'vp-pill-active': selectedTag?.kind === t.kind && selectedTag?.name === t.name }"
                @click="toggleTag(t.kind, t.name)"
              >
                {{ t.name }}
              </button>
            </div>
            <div v-if="!stickyTagsExpanded && stickyTagsOverflow" class="vp-sticky-fade" aria-hidden="true" />
          </div>

          <button
            v-if="stickyTagsOverflow || stickyTagsExpanded"
            type="button"
            class="vp-sticky-toggle"
            :title="stickyTagsExpanded ? '收起标签' : '展开全部标签'"
            :aria-label="stickyTagsExpanded ? '收起标签' : '展开全部标签'"
            @click="toggleStickyExpand"
          >
            <svg
              viewBox="0 0 24 24"
              class="vp-chevron-ico"
              :class="{ 'vp-chevron-rotated': stickyTagsExpanded }"
              fill="none"
              stroke="currentColor"
              stroke-width="2.2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>
        </div>
      </div>
    </Transition>

    <!-- 主体双栏容器 -->
    <div class="vp-container">
      <!-- 桌面端侧栏（sticky 限高视口，标签区独立滚动） -->
      <aside class="vp-sidebar">
        <div class="vp-sidebar-sticky">
          <!-- 主播名片 -->
          <section class="vp-surface vp-profile-card">
            <div class="vp-profile-tools">
              <div class="vp-tool-group">
                <button
                  v-if="showQrExport"
                  type="button"
                  class="vp-icon-btn"
                  title="生成歌单二维码"
                  @click="emit('openQr')"
                >
                  <svg viewBox="0 0 24 24" class="vp-svg" fill="none" stroke="currentColor" stroke-width="2">
                    <rect x="3" y="3" width="7" height="7" rx="1" />
                    <rect x="14" y="3" width="7" height="7" rx="1" />
                    <rect x="3" y="14" width="7" height="7" rx="1" />
                    <path d="M14 14h3v3h-3zM18 18h3v3h-3zM14 19h2" />
                  </svg>
                </button>
              </div>
              <button type="button" class="vp-icon-btn" :title="themeModeLabel" @click="emit('cycleTheme')">
                <svg viewBox="0 0 24 24" class="vp-svg" fill="none" stroke="currentColor" stroke-width="2">
                  <path v-if="dark" d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                  <template v-else>
                    <circle cx="12" cy="12" r="4" />
                    <path
                      d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"
                    />
                  </template>
                </svg>
              </button>
            </div>

            <component
              :is="avatarLink ? 'a' : 'div'"
              :href="avatarLink?.href"
              :target="avatarLink ? '_blank' : undefined"
              :rel="avatarLink ? 'noopener noreferrer' : undefined"
              :title="avatarLink ? `点击前往${avatarLink.label}` : undefined"
              class="vp-disc-link"
            >
              <div class="vp-disc-ring">
                <div class="vp-disc-avatar-shell">
                  <ViewerAvatar :uid="meta.uid" :avatar="meta.avatar" :avatar-manual="meta.avatarManual" :size="108" />
                </div>
                <span class="vp-disc-dot" aria-hidden="true" />
              </div>
            </component>

            <h2 class="vp-profile-title">{{ meta.title }}</h2>
            <p v-if="meta.subtitle" class="vp-profile-sub">{{ meta.subtitle }}</p>

            <a v-if="avatarLink" :href="avatarLink.href" target="_blank" rel="noopener noreferrer" class="vp-link-chip">
              <span v-if="avatarLink.kind === 'live'" class="vp-live-dot" aria-hidden="true" />
              <span>前往{{ avatarLink.label }}</span>
              <svg viewBox="0 0 24 24" class="vp-link-ico" fill="none" stroke="currentColor" stroke-width="2.2">
                <path d="M7 17L17 7M10 7h7v7" />
              </svg>
            </a>

            <div class="vp-profile-meta">{{ dataMeta }}</div>
          </section>

          <!-- 筛选卡片 -->
          <section class="vp-surface vp-filter-card">
            <div class="vp-search-wrap">
              <svg viewBox="0 0 24 24" class="vp-search-ico" fill="none" stroke="currentColor" stroke-width="2">
                <circle cx="11" cy="11" r="7" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <input
                ref="searchInputRef"
                v-model="keyword"
                type="search"
                class="vp-search-input"
                placeholder="搜索歌名、歌手、编号 (/)"
              />
            </div>

            <div class="vp-action-row">
              <button type="button" class="vp-btn-soft" @click="shuffle">
                <svg viewBox="0 0 24 24" class="vp-svg" fill="none" stroke="currentColor" stroke-width="2">
                  <polyline points="16 3 21 3 21 8" />
                  <line x1="4" y1="20" x2="21" y2="3" />
                  <polyline points="21 16 21 21 16 21" />
                  <line x1="15" y1="15" x2="21" y2="21" />
                  <line x1="4" y1="4" x2="9" y2="9" />
                </svg>
                <span>打乱顺序</span>
              </button>
              <button type="button" class="vp-btn-soft" @click="randomPick">
                <svg viewBox="0 0 24 24" class="vp-svg" fill="none" stroke="currentColor" stroke-width="2">
                  <rect x="3" y="3" width="18" height="18" rx="3" />
                  <circle cx="8.5" cy="8.5" r="1.2" fill="currentColor" />
                  <circle cx="15.5" cy="8.5" r="1.2" fill="currentColor" />
                  <circle cx="12" cy="12" r="1.2" fill="currentColor" />
                  <circle cx="8.5" cy="15.5" r="1.2" fill="currentColor" />
                  <circle cx="15.5" cy="15.5" r="1.2" fill="currentColor" />
                </svg>
                <span>随机点歌</span>
              </button>
            </div>

            <div class="vp-filter-summary">
              <span>
                {{
                  filtered.length === songs.length
                    ? `共 ${songs.length} 首`
                    : `筛选出 ${filtered.length} / ${songs.length} 首`
                }}
              </span>
              <button v-if="hasActiveFilters" type="button" class="vp-clear-btn" @click="clearFilters">清空筛选</button>
            </div>

            <div v-if="tags.length > 0" class="vp-tag-scroll">
              <div class="vp-tag-list">
                <button
                  v-for="t in tags"
                  :key="`${t.kind}-${t.name}`"
                  type="button"
                  class="vp-pill"
                  :class="{ 'vp-pill-active': selectedTag?.kind === t.kind && selectedTag?.name === t.name }"
                  @click="toggleTag(t.kind, t.name)"
                >
                  <span>{{ t.name }}</span>
                  <span class="vp-pill-count">{{ t.count }}</span>
                </button>
              </div>
            </div>
          </section>
        </div>
      </aside>

      <!-- 主歌曲网格列 -->
      <main ref="mainEl" class="vp-main">
        <!-- 移动端筛选面板 -->
        <section ref="mobilePanelRef" class="vp-surface vp-mobile-panel">
          <div class="vp-search-wrap">
            <svg viewBox="0 0 24 24" class="vp-search-ico" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="11" cy="11" r="7" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input v-model="keyword" type="search" class="vp-search-input" placeholder="搜索歌名、歌手、编号..." />
          </div>

          <div class="vp-action-row">
            <button type="button" class="vp-btn-soft" @click="shuffle">打乱顺序</button>
            <button type="button" class="vp-btn-soft" @click="randomPick">随机点歌</button>
          </div>

          <div v-if="tags.length > 0" class="vp-mobile-tags-block">
            <div class="vp-mobile-tags-stage">
              <div
                ref="mobileTagListRef"
                class="vp-tag-list vp-mobile-tag-list"
                :style="{
                  maxHeight:
                    mobileTagsExpanded || !mobileTagsOverflow ? `${mobileTagsContentH}px` : `${MOBILE_COLLAPSED_H}px`
                }"
              >
                <button
                  v-for="t in tags"
                  :key="`m-${t.kind}-${t.name}`"
                  type="button"
                  class="vp-pill"
                  :class="{ 'vp-pill-active': selectedTag?.kind === t.kind && selectedTag?.name === t.name }"
                  @click="toggleTag(t.kind, t.name)"
                >
                  <span>{{ t.name }}</span>
                  <span class="vp-pill-count">{{ t.count }}</span>
                </button>
              </div>
              <Transition name="vp-fade">
                <div v-if="!mobileTagsExpanded && mobileTagsOverflow" class="vp-mobile-tags-fade" aria-hidden="true" />
              </Transition>
            </div>
            <button
              v-if="mobileTagsOverflow"
              type="button"
              class="vp-expand-btn"
              @click="mobileTagsExpanded = !mobileTagsExpanded"
            >
              <span>{{ mobileTagsExpanded ? '收起标签' : `展开全部标签 (${tags.length})` }}</span>
              <svg
                viewBox="0 0 24 24"
                class="vp-chevron-ico"
                :class="{ 'vp-chevron-rotated': mobileTagsExpanded }"
                fill="none"
                stroke="currentColor"
                stroke-width="2.2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </button>
          </div>
        </section>

        <!-- 虚拟滚动歌曲网格 -->
        <div
          v-if="filtered.length > 0"
          ref="gridRef"
          class="vp-grid-outer"
          :class="{ 'vp-grid-shuffling': shuffling }"
          :style="{ height: `${rows.length * ROW_H}px` }"
        >
          <div class="vp-grid-inner" :style="{ transform: `translateY(${firstVisible * ROW_H}px)` }">
            <div
              v-for="(row, ri) in visibleRows"
              :key="row[0]!.id"
              class="vp-grid-row"
              :style="{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }"
            >
              <ViewerSongCard
                v-for="(song, ci) in row"
                :key="song.id"
                :song="song"
                :no="numberById.get(song.id) ?? 0"
                :dark="dark"
                :card-width="cardW"
                :tag-counts="genreCounts"
                :empty-field-text="meta.emptyFieldText"
                :highlighted="song.id === highlightId"
                :copied="song.id === copiedId"
                :style="{ '--i': (ri * 2 + ci) % 8 }"
                @order="orderSong"
              />
            </div>
          </div>
        </div>

        <!-- 筛选无结果空态 -->
        <div v-else class="vp-surface vp-empty">
          <p class="vp-empty-title">没有找到符合条件的歌曲</p>
          <button v-if="hasActiveFilters" type="button" class="vp-clear-btn" @click="clearFilters">清除筛选条件</button>
        </div>

        <slot name="footer" :data-meta="dataMeta" />
      </main>
    </div>

    <!-- 回到顶部 -->
    <Transition name="vp-fade">
      <button v-if="showBackTop" type="button" class="vp-back-top" title="回到顶部" @click="backToTop">
        <svg viewBox="0 0 24 24" class="vp-svg" fill="none" stroke="currentColor" stroke-width="2">
          <line x1="12" y1="19" x2="12" y2="5" />
          <polyline points="5 12 12 5 19 12" />
        </svg>
      </button>
    </Transition>

    <!-- Toast 轻提示（从下往上平滑滑入与渐隐） -->
    <TransitionGroup name="vp-toast-up" tag="div" class="vp-toast-stack" aria-live="polite">
      <div
        v-for="t in toasts"
        :key="t.id"
        class="vp-toast"
        :class="t.type === 'error' ? 'vp-toast-error' : 'vp-toast-ok'"
      >
        {{ t.text }}
      </div>
    </TransitionGroup>
  </div>
</template>

<style scoped>
.vp-root {
  position: relative;
  min-height: 100vh;
  color: rgb(var(--v-text-primary));
  /* 与原版保持一致的系统字体栈，避免显式声明 Microsoft YaHei 后在部分字重下触发伪加粗 */
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, 'Noto Sans', sans-serif;
  -webkit-font-smoothing: antialiased;
}

.vp-bg-layer {
  position: fixed;
  inset: 0;
  z-index: 0;
  background-color: rgb(var(--v-bg-base));
  pointer-events: none;
}

.vp-bg-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.vp-bg-desktop {
  display: none;
}

.vp-bg-mobile {
  display: block;
}

@media (min-width: 1024px) {
  .vp-root:not(.vp-force-mobile) .vp-bg-desktop {
    display: block;
  }
  .vp-root:not(.vp-force-mobile) .vp-bg-mobile {
    display: none;
  }
}

.vp-bg-scrim {
  position: absolute;
  inset: 0;
  background: linear-gradient(
    180deg,
    rgb(var(--v-bg-scrim) / calc(var(--v-bg-scrim-a, 0.42) * 0.78)) 0%,
    rgb(var(--v-bg-scrim) / var(--v-bg-scrim-a, 0.42)) 55%,
    rgb(var(--v-bg-scrim) / calc(var(--v-bg-scrim-a, 0.42) * 1.15)) 100%
  );
  backdrop-filter: blur(2px);
}

/* 无壁纸时的克制柔和氛围光晕，保持原版淡雅底色不过度压深 */
.vp-ambient-glow {
  position: absolute;
  inset: 0;
  background-image:
    radial-gradient(640px circle at 10% 8%, rgb(var(--v-brand) / 0.055), transparent 68%),
    radial-gradient(560px circle at 92% 90%, rgb(var(--v-brand) / 0.04), transparent 68%);
}

/* 通透大圆角玻璃表面 */
.vp-surface {
  background-color: rgb(var(--v-bg-card) / var(--v-panel-alpha, 0.88));
  backdrop-filter: blur(20px) saturate(165%);
  -webkit-backdrop-filter: blur(20px) saturate(165%);
  border: 1px solid var(--v-glass-border, rgba(255, 255, 255, 0.82));
  border-radius: 24px;
  box-shadow:
    0 12px 36px -10px rgb(var(--v-brand) / 0.14),
    0 2px 10px rgba(15, 23, 42, 0.04),
    inset 0 1px 0 var(--v-glass-highlight, rgba(255, 255, 255, 0.92));
}

.vp-has-bg .vp-surface {
  background-color: rgb(var(--v-bg-card) / 0.78);
  backdrop-filter: blur(22px) saturate(175%);
  -webkit-backdrop-filter: blur(22px) saturate(175%);
}

/* 移动端吸顶磨砂栏 */
.vp-mobile-header {
  position: sticky;
  top: 0;
  z-index: 50;
  background-color: rgb(var(--v-bg-card) / 0.82);
  backdrop-filter: blur(20px) saturate(170%);
  -webkit-backdrop-filter: blur(20px) saturate(170%);
  border-bottom: 1px solid var(--v-glass-border, rgba(255, 255, 255, 0.6));
  box-shadow: 0 4px 20px -6px rgb(var(--v-brand) / 0.1);
}

.vp-mobile-header-inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-height: 56px;
  padding: 8px 14px;
}

.vp-mobile-id {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex: 1;
}

.vp-mobile-avatar-link {
  display: inline-flex;
  padding: 2px;
  border-radius: 9999px;
  border: 1.5px solid rgb(var(--v-brand) / 0.45);
  text-decoration: none;
  flex-shrink: 0;
}

.vp-mobile-titles {
  min-width: 0;
  flex: 1;
}

.vp-mobile-title {
  margin: 0;
  font-size: 15px;
  line-height: 20px;
  font-weight: 700;
  color: rgb(var(--v-text-primary));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.vp-mobile-sub {
  margin: 1px 0 0;
  font-size: 11px;
  line-height: 15px;
  color: rgb(var(--v-text-secondary));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.vp-mobile-count {
  font-size: 11px;
  font-weight: 500;
  padding: 2px 8px;
  border-radius: 9999px;
  color: rgb(var(--v-brand-strong));
  background-color: rgb(var(--v-brand) / 0.12);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  flex-shrink: 0;
}

.vp-mobile-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.vp-mobile-sticky-bar {
  position: fixed;
  top: 56px;
  left: 0;
  right: 0;
  z-index: 40;
  padding: 10px 14px;
  background-color: rgb(var(--v-bg-card) / 0.88);
  backdrop-filter: blur(20px) saturate(170%);
  -webkit-backdrop-filter: blur(20px) saturate(170%);
  border-bottom: 1px solid var(--v-glass-border, rgba(255, 255, 255, 0.5));
  border-radius: 0 0 18px 18px;
  box-shadow: 0 10px 26px -8px rgba(15, 23, 42, 0.14);
}

.vp-sticky-tags-row {
  margin-top: 8px;
  display: flex;
  align-items: flex-start;
  gap: 6px;
}

.vp-sticky-tags-wrap {
  position: relative;
  min-width: 0;
  flex: 1;
}

.vp-sticky-tags {
  display: flex;
  gap: 6px;
  padding-bottom: 1px;
  scrollbar-width: none;
  transition: max-height 0.3s cubic-bezier(0.215, 0.61, 0.355, 1);
}

.vp-sticky-tags::-webkit-scrollbar {
  display: none;
}

.vp-sticky-tags-collapsed {
  flex-wrap: nowrap;
  overflow-x: auto;
}

.vp-sticky-tags-expanded {
  flex-wrap: wrap;
  overflow: hidden;
}

.vp-sticky-fade {
  pointer-events: none;
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: 20px;
  background: linear-gradient(to left, rgb(var(--v-bg-card) / 0.94), transparent);
}

.vp-sticky-toggle {
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 9999px;
  background-color: rgb(var(--v-brand) / 0.12);
  color: rgb(var(--v-brand-strong));
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition:
    background-color 0.16s ease,
    transform 0.16s ease;
}

.vp-sticky-toggle:hover {
  background-color: rgb(var(--v-brand) / 0.2);
}

.vp-sticky-toggle:active {
  transform: scale(0.92);
}

.vp-chevron-ico {
  width: 13px;
  height: 13px;
  display: block;
  transition: transform 0.24s cubic-bezier(0.215, 0.61, 0.355, 1);
}

.vp-chevron-rotated {
  transform: rotate(180deg);
}

/* 主体容器（对齐原版 1720px 最大宽与紧凑边距，大屏留白更克制、同屏容纳更多卡片） */
.vp-container {
  position: relative;
  z-index: 1;
  max-width: 1720px;
  margin: 0 auto;
  display: flex;
  gap: 24px;
  padding: 16px;
}

.vp-sidebar {
  display: none;
  width: 300px;
  flex-shrink: 0;
}

.vp-mobile-panel {
  padding: 16px;
  margin-bottom: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

@media (min-width: 1024px) {
  .vp-root:not(.vp-force-mobile) .vp-mobile-header,
  .vp-root:not(.vp-force-mobile) .vp-mobile-panel,
  .vp-root:not(.vp-force-mobile) .vp-mobile-sticky-bar {
    display: none;
  }
  .vp-root:not(.vp-force-mobile) .vp-sidebar {
    display: block;
  }
  .vp-root:not(.vp-force-mobile) .vp-container {
    padding: 32px 24px 28px;
  }
}

.vp-sidebar-sticky {
  position: sticky;
  top: 24px;
  display: flex;
  flex-direction: column;
  gap: 20px;
  max-height: calc(100vh - 48px);
}

/* 主播名片：大圆角玻璃卡 + 旋转唱片机 */
.vp-profile-card {
  padding: 18px 20px 22px;
  display: flex;
  flex-direction: column;
  align-items: center;
  flex-shrink: 0;
}

.vp-profile-tools {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}

.vp-tool-group {
  display: flex;
  align-items: center;
  gap: 8px;
}

.vp-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border: 0;
  border-radius: 12px;
  background-color: rgb(var(--v-brand) / 0.12);
  color: rgb(var(--v-brand-strong));
  cursor: pointer;
  transition:
    transform 0.18s ease,
    background-color 0.18s ease,
    box-shadow 0.18s ease;
}

.vp-icon-btn:hover {
  background-color: rgb(var(--v-brand) / 0.2);
  box-shadow: 0 4px 12px rgb(var(--v-brand) / 0.18);
}

.vp-icon-btn:active {
  transform: scale(0.92);
}

.vp-svg {
  width: 16px;
  height: 16px;
  display: block;
}

.vp-disc-link {
  display: inline-flex;
  text-decoration: none;
  margin-top: 4px;
  transition: transform 0.24s cubic-bezier(0.215, 0.61, 0.355, 1);
}

.vp-disc-link:hover {
  transform: scale(1.04);
}

.vp-disc-ring {
  position: relative;
  width: 140px;
  height: 140px;
  border-radius: 9999px;
  border: 3px solid rgb(var(--v-brand) / 0.36);
  display: flex;
  align-items: center;
  justify-content: center;
  background: radial-gradient(
    circle at center,
    rgb(var(--v-brand) / 0.08) 54%,
    rgb(var(--v-brand) / 0.14) 72%,
    transparent 100%
  );
  box-shadow: 0 0 28px rgb(var(--v-brand) / 0.22);
  animation: vp-disc-spin 12s linear infinite;
}

.vp-disc-avatar-shell {
  width: 112px;
  height: 112px;
  border-radius: 9999px;
  padding: 2px;
  background-color: rgb(var(--v-bg-card));
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 4px 14px rgba(15, 23, 42, 0.14);
}

.vp-disc-dot {
  position: absolute;
  top: 6px;
  left: 50%;
  transform: translateX(-50%);
  width: 9px;
  height: 9px;
  border-radius: 9999px;
  background-color: rgb(var(--v-brand));
  box-shadow: 0 0 10px rgb(var(--v-brand) / 0.7);
}

@keyframes vp-disc-spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

.vp-profile-title {
  margin: 12px 0 0;
  font-size: 18px;
  line-height: 28px;
  font-weight: 700;
  color: rgb(var(--v-text-primary));
  text-align: center;
  text-wrap: balance;
}

.vp-profile-sub {
  margin: 5px 0 0;
  font-size: 13px;
  line-height: 19px;
  color: rgb(var(--v-text-secondary));
  text-align: center;
  text-wrap: balance;
}

.vp-link-chip {
  margin-top: 10px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 13px;
  border-radius: 9999px;
  font-size: 12px;
  font-weight: 500;
  text-decoration: none;
  color: rgb(var(--v-brand-strong));
  background-color: rgb(var(--v-brand) / 0.12);
  transition:
    transform 0.18s ease,
    background-color 0.18s ease,
    box-shadow 0.18s ease;
}

.vp-link-chip:hover {
  background-color: rgb(var(--v-brand) / 0.21);
  box-shadow: 0 4px 14px rgb(var(--v-brand) / 0.2);
  transform: translateY(-1px);
}

.vp-live-dot {
  width: 7px;
  height: 7px;
  border-radius: 9999px;
  background-color: rgb(var(--v-brand));
  box-shadow: 0 0 0 3px rgb(var(--v-brand) / 0.22);
}

.vp-link-ico {
  width: 12px;
  height: 12px;
}

.vp-profile-meta {
  margin-top: 10px;
  font-size: 11px;
  color: rgb(var(--v-text-tertiary));
  font-variant-numeric: tabular-nums;
  text-align: center;
}

/* 筛选玻璃卡 */
.vp-filter-card {
  padding: 18px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-height: 0;
  overflow: hidden;
}

.vp-search-wrap {
  position: relative;
  flex-shrink: 0;
}

.vp-search-ico {
  position: absolute;
  left: 14px;
  top: 50%;
  transform: translateY(-50%);
  width: 16px;
  height: 16px;
  color: rgb(var(--v-brand-strong));
  opacity: 0.85;
  pointer-events: none;
}

.vp-search-input {
  width: 100%;
  height: 44px;
  box-sizing: border-box;
  padding: 0 14px 0 40px;
  border-radius: 14px;
  border: 1px solid rgb(var(--v-brand) / 0.12);
  background-color: rgb(var(--v-bg-base) / 0.78);
  color: rgb(var(--v-text-primary));
  font-size: 14px;
  font-family: inherit;
  outline: none;
  transition:
    border-color 0.18s ease,
    box-shadow 0.18s ease,
    background-color 0.18s ease;
}

.vp-search-compact .vp-search-input {
  height: 38px;
  font-size: 13px;
}

.vp-search-input:focus {
  border-color: rgb(var(--v-brand) / 0.5);
  background-color: rgb(var(--v-bg-card));
  box-shadow: 0 0 0 3px rgb(var(--v-brand) / 0.2);
}

.vp-action-row {
  display: flex;
  gap: 10px;
  flex-shrink: 0;
}

.vp-btn-soft {
  flex: 1;
  height: 40px;
  padding: 0 14px;
  border-radius: 14px;
  border: 0;
  background-color: rgb(var(--v-brand) / 0.13);
  color: rgb(var(--v-brand-strong));
  font-size: 13px;
  font-weight: 700;
  font-family: inherit;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  cursor: pointer;
  white-space: nowrap;
  transition:
    transform 0.18s ease,
    background-color 0.18s ease,
    box-shadow 0.18s ease;
}

.vp-btn-soft:hover {
  background-color: rgb(var(--v-brand) / 0.21);
  box-shadow: 0 6px 16px -4px rgb(var(--v-brand) / 0.24);
}

.vp-btn-soft:active {
  transform: scale(0.95);
}

.vp-filter-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: rgb(var(--v-text-secondary));
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.vp-clear-btn {
  padding: 0;
  border: 0;
  background: transparent;
  font-size: 12px;
  font-weight: 700;
  font-family: inherit;
  color: rgb(var(--v-brand-strong));
  cursor: pointer;
}

.vp-clear-btn:hover {
  text-decoration: underline;
}

.vp-tag-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding-right: 4px;
  scrollbar-width: thin;
  scrollbar-color: rgb(var(--v-brand) / 0.24) transparent;
}

.vp-tag-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.vp-mobile-tags-stage {
  position: relative;
}

.vp-mobile-tag-list {
  overflow: hidden;
  transition: max-height 0.32s cubic-bezier(0.215, 0.61, 0.355, 1);
}

.vp-mobile-tags-fade {
  pointer-events: none;
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 30px;
  background: linear-gradient(to top, rgb(var(--v-bg-card) / 0.96), transparent);
}

/* 圆润胶囊筛选标签：未选中 font-weight 500 保证 Windows 清晰不伪加粗，选中 700 原生加粗 */
.vp-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 12px;
  border-radius: 9999px;
  border: 0;
  background-color: rgb(var(--v-text-primary) / 0.06);
  color: rgb(var(--v-text-secondary));
  font-size: 13px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  transition:
    transform 0.16s ease,
    color 0.16s ease,
    background-color 0.16s ease,
    box-shadow 0.16s ease;
}

.vp-pill-sm {
  height: 28px;
  padding: 0 11px;
  font-size: 12px;
}

.vp-pill:hover {
  color: rgb(var(--v-brand-strong));
  background-color: rgb(var(--v-brand) / 0.12);
}

.vp-pill:active {
  transform: scale(0.95);
}

.vp-pill-active {
  background-color: rgb(var(--v-on-brand-bg));
  color: rgb(var(--v-on-brand));
  font-weight: 700;
  box-shadow: 0 4px 14px -2px rgb(var(--v-brand) / 0.38);
}

.vp-pill-active:hover {
  background-color: rgb(var(--v-on-brand-bg));
  color: rgb(var(--v-on-brand));
  opacity: 0.94;
}

.vp-pill-count {
  font-size: 11px;
  opacity: 0.72;
  font-variant-numeric: tabular-nums;
}

.vp-mobile-tags-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.vp-expand-btn {
  align-self: center;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 12px;
  border: 0;
  border-radius: 9999px;
  background-color: rgb(var(--v-brand) / 0.1);
  color: rgb(var(--v-brand-strong));
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  transition: background-color 0.16s ease;
}

.vp-expand-btn:hover {
  background-color: rgb(var(--v-brand) / 0.18);
}

/* 歌曲主网格 */
.vp-main {
  flex: 1;
  min-width: 0;
}

.vp-grid-outer {
  position: relative;
  margin-top: 8px;
}

@media (min-width: 1024px) {
  .vp-root:not(.vp-force-mobile) .vp-grid-outer {
    margin-top: 0;
  }
}

.vp-grid-inner {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
}

.vp-grid-row {
  display: grid;
  gap: 16px;
  margin-bottom: 16px;
}

.vp-grid-shuffling .vsc-card {
  animation: vp-shuffle-in 0.46s cubic-bezier(0.215, 0.61, 0.355, 1) calc(var(--i, 0) * 45ms) backwards;
}

@keyframes vp-shuffle-in {
  0% {
    opacity: 0.32;
    transform: translateY(-10px) rotate(-1.6deg) scale(0.95);
  }
  60% {
    opacity: 1;
    transform: translateY(2px) rotate(0.6deg) scale(1.015);
  }
  100% {
    opacity: 1;
    transform: none;
  }
}

.vp-empty {
  padding: 64px 20px;
  text-align: center;
}

.vp-empty-title {
  margin: 0 0 10px;
  font-size: 14px;
  font-weight: 500;
  color: rgb(var(--v-text-secondary));
}

.vp-back-top {
  position: fixed;
  right: 20px;
  bottom: 24px;
  z-index: 50;
  width: 44px;
  height: 44px;
  border-radius: 9999px;
  border: 1px solid var(--v-glass-border, rgba(255, 255, 255, 0.7));
  background-color: rgb(var(--v-bg-card) / 0.88);
  backdrop-filter: blur(18px) saturate(160%);
  -webkit-backdrop-filter: blur(18px) saturate(160%);
  color: rgb(var(--v-brand-strong));
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  box-shadow: 0 8px 24px -4px rgb(var(--v-brand) / 0.25);
  transition:
    transform 0.18s ease,
    box-shadow 0.18s ease;
}

.vp-back-top:hover {
  transform: translateY(-2px);
  box-shadow: 0 12px 28px -4px rgb(var(--v-brand) / 0.36);
}

.vp-toast-stack {
  position: fixed;
  bottom: 24px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 120;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  pointer-events: none;
}

.vp-toast {
  max-width: 84vw;
  padding: 10px 18px;
  border-radius: 9999px;
  font-size: 13px;
  font-weight: 500;
  color: #fff;
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
  box-shadow: 0 10px 28px -4px rgba(0, 0, 0, 0.28);
}

.vp-toast-ok {
  background-color: rgba(17, 24, 39, 0.86);
}

.vp-toast-error {
  background-color: rgba(220, 38, 38, 0.92);
}

.vp-fade-enter-active,
.vp-fade-leave-active,
.vp-slide-enter-active,
.vp-slide-leave-active {
  transition:
    opacity 0.22s ease,
    transform 0.22s cubic-bezier(0.215, 0.61, 0.355, 1);
}

.vp-fade-enter-from,
.vp-fade-leave-to {
  opacity: 0;
}

.vp-slide-enter-from,
.vp-slide-leave-to {
  opacity: 0;
  transform: translateY(-100%);
}

.vp-toast-up-enter-active {
  transition:
    opacity 0.28s cubic-bezier(0.22, 1, 0.36, 1),
    transform 0.28s cubic-bezier(0.22, 1, 0.36, 1);
}

.vp-toast-up-leave-active {
  transition:
    opacity 0.2s ease,
    transform 0.2s ease;
}

.vp-toast-up-move {
  transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1);
}

.vp-toast-up-enter-from {
  opacity: 0;
  transform: translateY(18px) scale(0.96);
}

.vp-toast-up-leave-to {
  opacity: 0;
  transform: translateY(8px) scale(0.96);
}

@media (prefers-reduced-motion: reduce) {
  .vp-disc-ring,
  .vp-grid-shuffling .vsc-card {
    animation: none;
  }
  .vp-toast-up-enter-active,
  .vp-toast-up-leave-active,
  .vp-toast-up-move {
    transition: opacity 0.15s ease;
  }
  .vp-toast-up-enter-from,
  .vp-toast-up-leave-to {
    transform: none;
  }
}
</style>
