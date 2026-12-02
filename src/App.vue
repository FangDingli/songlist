<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef, watch, watchEffect } from 'vue'
import { useElementSize, useWindowSize, useWindowScroll } from '@vueuse/core'
import type { FilterTag, Song, StreamerMeta } from '@/types'
import { DATA_BASE_URL, FALLBACK_META, dataUrl, formatOrder } from '@/config'
import { getStreamerId } from '@/utils/streamer'
import { applyStreamerTheme } from '@/utils/theme'
import { songLangs, songTags, withIds } from '@/utils/songs'
import SongCard from '@/components/SongCard.vue'
import LandingPage from '@/components/LandingPage.vue'
import FilterPanel from '@/components/FilterPanel.vue'
import MobileFilterBar from '@/components/MobileFilterBar.vue'
import QrModal from '@/components/QrModal.vue'
import RotatingDisc from '@/components/RotatingDisc.vue'
import { useClipboard } from '@/composables/useClipboard'
import { useToast } from '@/composables/useToast'
import { useTheme } from '@/composables/useTheme'
import { resolveAvatar } from '@/utils/avatar'
import AvatarImage from '@/components/AvatarImage.vue'
import SonglistImageModal from '@/components/SonglistImageModal.vue'

const { copy } = useClipboard()
const { toasts, show } = useToast()
const { mode, resolved, cycleMode } = useTheme()

/* ---------- 主播识别与数据加载 ---------- */
const streamerId = ref<string | null>(getStreamerId())
// 根路径渲染系统介绍页
const isLanding = computed(() => streamerId.value === null)
const meta = ref<StreamerMeta>({ ...FALLBACK_META })
const songs = shallowRef<Song[]>([])
// ready:数据就绪;loading:拉取中;not-found:该主播没有数据
const dataStatus = ref<'loading' | 'ready' | 'not-found'>('loading')
// 数据更新日期来自主播配置(meta.songsUpdatedAt),由转换脚本写入
const updatedAt = computed(() => meta.value.songsUpdatedAt ?? '')

/** 拉取 json:配置了数据源时优先,404/网络失败回落同源仓库文件(兜底) */
async function fetchJson(path: string): Promise<unknown | null> {
  if (DATA_BASE_URL) {
    try {
      const res = await fetch(dataUrl(path), { cache: 'no-cache' })
      // await 让 json() 的解析失败(如 SPA 回退返回 HTML)也落入本函数的 catch,
      // 裸 return res.json() 会把拒绝漏给调用方
      if (res.ok) return await res.json()
    } catch {
      /* 数据源不可达,回落同源 */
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
  if (isLanding.value) return
  let id = streamerId.value as string

  // 配置:数据源/仓库均 404 时,查入驻清单的别名(如中文路径)反查真实 id
  let config = (await fetchJson(`/streamers/${id}/config.json`)) as StreamerMeta | null
  if (!config) {
    const manifest = (await fetchJson('/streamers.json')) as Array<{ id: string; config: StreamerMeta }> | null
    const hit = manifest?.find(s => s.config.aliases?.some(a => a.trim().toLowerCase() === id.toLowerCase()))
    if (hit) {
      id = hit.id
      streamerId.value = id // 展示与二维码使用真实 id,URL 保持别名不变
      config = hit.config
    }
  }
  if (!config) {
    dataStatus.value = 'not-found'
    return
  }
  meta.value = { ...FALLBACK_META, ...config }

  // 歌曲:配置拿到了再拉,避免无效请求;两步任一失败按「没有找到主播」处理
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
  document.title = isLanding.value ? '省心的主播歌单展示' : meta.value.title
})

// 主题色随主播配置与亮暗模式联动
watchEffect(() => applyStreamerTheme(meta.value.theme, resolved.value === 'dark', meta.value.themeForced))

/* ---------- 虚拟滚动常量(行高需与 song-card 的 h-90px + 间距一致) ---------- */
const CARD_H = 90
const GAP = 16
const ROW_H = CARD_H + GAP
const CARD_MIN_W = 240
/** 窄屏(手机)阈值:低于此宽度按 mobileCols 决定列数,宽屏仍按 CARD_MIN_W 自适应 */
const MOBILE_MAX_W = 640
/** 主播未配置时的手机端默认列数(1 列);仅 1 / 2 两档,tag 多的歌单适合 1 列 */
const DEFAULT_MOBILE_COLS = 1
/** 观众手动覆盖的偏好按主播 id 存本地,互不串扰;键为前缀 + id */
const MOBILE_COLS_KEY = 'songlist:mobileCols:'
const OVERSCAN = 3
const MOBILE_BAR_TOP = 52 // 移动端吸顶栏高度

const themeIcon = computed(() =>
  mode.value === 'auto' ? 'i-carbon-contrast' : mode.value === 'light' ? 'i-carbon-sun' : 'i-carbon-moon'
)
const themeTitle = computed(() =>
  mode.value === 'auto'
    ? '主题:跟随系统(点击切换为亮色)'
    : mode.value === 'light'
      ? '主题:亮色(点击切换为暗色)'
      : '主题:暗色(点击切换为跟随系统)'
)

const keyword = ref('')
// 单选筛选:全局最多选中一个 tag,再点同款取消,点其他替换
const selectedTag = ref<{ kind: FilterTag['kind']; name: string } | null>(null)

// 打乱:每次点击重新生成一次全量随机序,之后随筛选增删顺序保持稳定
const shuffled = ref(false)
const randomRank = ref(new Map<number, number>())
// 打乱动画:网格短暂进入 shuffling 状态,卡片带错峰抖动入场
const shuffling = ref(false)
let shuffleTimer: ReturnType<typeof setTimeout> | undefined

const highlightId = ref<number | null>(null)

/** 统计维度取值及数量,按数量降序 */
function countBy(get: (s: Song) => string | string[]): Array<[string, number]> {
  const counter = new Map<string, number>()
  for (const song of songs.value) {
    const keys = get(song)
    for (const key of Array.isArray(keys) ? keys : [keys]) {
      counter.set(key, (counter.get(key) ?? 0) + 1)
    }
  }
  return [...counter.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh'))
}

// 「未知」是数据里的字面值(卡片上照常显示),但不作为可筛选的 tag
const languages = computed(() => countBy(s => songLangs(s)).filter(([name]) => name && name !== '未知'))
const genres = computed(() => countBy(s => songTags(s)).filter(([name]) => name && name !== '未知'))
/** 卡片 genre tag 用的全站计数:卡片上的 tag 按出现次数降序展示 */
const genreCounts = computed(() => new Map(genres.value))

/** 是否付费/SC 歌曲:「付费」「免费」筛选与计数共用 */
const isPaid = (s: Song) => !!s.paid || (!!s.sc && Number(s.sc) > 0)
const paidCount = computed(() => songs.value.filter(isPaid).length)

const tags = computed(() => [
  ...languages.value.map(([name, count]) => ({ name, count, kind: 'language' as const })),
  ...genres.value.map(([name, count]) => ({ name, count, kind: 'genre' as const })),
  // 有歌曲需要付费/SC 时,「付费」「免费」成对展示
  ...(paidCount.value
    ? [
        { name: '付费', count: paidCount.value, kind: 'paid' as const },
        { name: '免费', count: songs.value.length - paidCount.value, kind: 'free' as const }
      ]
    : [])
])

/** 歌名/歌手包含匹配 */
function matchKeyword(song: Song, kw: string): boolean {
  return song.title.toLowerCase().includes(kw) || song.singer.toLowerCase().includes(kw)
}

/** 标签筛选 + 随机序后的「当前列表」:卡片编号与数字搜索都以此为准 */
const ordered = computed(() => {
  const sel = selectedTag.value
  const byTag = songs.value.filter(song => {
    if (!sel) return true
    if (sel.kind === 'language') return songLangs(song).includes(sel.name)
    if (sel.kind === 'genre') return songTags(song).includes(sel.name)
    if (sel.kind === 'paid') return isPaid(song)
    return !isPaid(song)
  })
  return shuffled.value
    ? [...byTag].sort((a, b) => (randomRank.value.get(a.id) ?? 0) - (randomRank.value.get(b.id) ?? 0))
    : byTag
})

/** 当前编号映射:关键词只筛列表、不改编号,否则搜 18 出来显示 01,观众没法确认找的就是 18 号 */
const numberById = computed(() => new Map(ordered.value.map((song, i) => [song.id, i + 1])))

const filtered = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  if (!kw) return ordered.value
  // 纯数字(≤4 位):同时匹配「当前列表编号」与歌名/歌手,输入 18 即定位 18 号
  if (/^\d{1,4}$/.test(kw)) {
    const no = Number(kw)
    return ordered.value.filter((song, i) => i + 1 === no || matchKeyword(song, kw))
  }
  return ordered.value.filter(song => matchKeyword(song, kw))
})

const hasActiveFilters = computed(() => keyword.value.trim() !== '' || selectedTag.value !== null)

function toggleTag(kind: FilterTag['kind'], name: string) {
  const cur = selectedTag.value
  selectedTag.value = cur && cur.kind === kind && cur.name === name ? null : { kind, name }
}

function clearFilters() {
  keyword.value = ''
  selectedTag.value = null
}

function shuffle() {
  const ids = songs.value.map(s => s.id)
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[ids[i], ids[j]] = [ids[j], ids[i]]
  }
  randomRank.value = new Map(ids.map((id, idx) => [id, idx]))
  shuffled.value = true
  // 瞬时回顶:列表整体换血,平滑滚动反而拖沓
  window.scrollTo(0, 0)
  // 播放一轮错峰抖动动画,表现随机感
  shuffling.value = true
  clearTimeout(shuffleTimer)
  shuffleTimer = setTimeout(() => (shuffling.value = false), 900)
}

async function orderSong(song: Song) {
  const text = formatOrder(song, meta.value)
  const ok = await copy(text)
  show(ok ? `已复制:${text}` : '复制失败,请手动复制', ok ? 'success' : 'error')
}

/* ---------- 窗口级虚拟滚动:把列表按列数切块成行,只渲染视口附近的行 ---------- */
const mainEl = ref<HTMLElement | null>(null)
const { width: mainW } = useElementSize(mainEl)
const { y: scrollY } = useWindowScroll()
const { height: winH } = useWindowSize()

/* 手机端列数:主播配置(config.json 的 mobileCols)定默认值,观众可在顶栏临时覆盖。
   覆盖值按主播 id 存 localStorage,只影响当前主播页,不会带去别人的歌单。 */
const mobileColsOverride = ref<1 | 2 | null>(null) // null = 跟随主播配置
const mobileColsKey = () => `${MOBILE_COLS_KEY}${streamerId.value ?? ''}`

function readMobileColsOverride() {
  if (isLanding.value) return void (mobileColsOverride.value = null)
  try {
    const raw = localStorage.getItem(mobileColsKey())
    mobileColsOverride.value = raw === '1' || raw === '2' ? (Number(raw) as 1 | 2) : null
  } catch {
    mobileColsOverride.value = null // 隐私模式/禁用存储时静默降级
  }
}
// 别名反查会把 streamerId 换成真实 id,此时按新 id 重读偏好
watch(streamerId, readMobileColsOverride, { immediate: true })

const configuredMobileCols = computed<1 | 2>(() => (meta.value.mobileCols === 2 ? 2 : DEFAULT_MOBILE_COLS))
const mobileCols = computed<1 | 2>(() => mobileColsOverride.value ?? configuredMobileCols.value)
// 桌面浏览器窄窗口(<640px 容器)也走手机端列数,此时才显示切换按钮
const isNarrow = computed(() => mainW.value > 0 && mainW.value < MOBILE_MAX_W)

const cols = computed(() => {
  const w = mainW.value
  if (!w) return 4
  if (w < MOBILE_MAX_W) return mobileCols.value
  return Math.min(5, Math.max(1, Math.floor((w + GAP) / (CARD_MIN_W + GAP))))
})

/** 网格等宽列:卡片宽度直接由容器宽与列数算出,传给卡片算 tag 预算,避免逐卡测量 DOM */
const cardW = computed(() => {
  const w = mainW.value
  if (!w) return 0
  return (w - (cols.value - 1) * GAP) / cols.value
})

const rows = computed(() => {
  const list = filtered.value
  const out: Song[][] = []
  for (let i = 0; i < list.length; i += cols.value) out.push(list.slice(i, i + cols.value))
  return out
})

const gridRef = ref<HTMLElement | null>(null)

/** 顶栏按钮:1 列 ⇄ 2 列;切回主播配置的值时清掉覆盖,恢复「跟随主播设置」 */
async function toggleMobileCols() {
  // 列数变化会让总行数(页面高度)突变,先记住当前可见的第一首歌,切换后滚回同一位置
  const grid = gridRef.value
  const gridTop = grid ? grid.getBoundingClientRect().top + scrollY.value : 0
  const rel = Math.max(0, scrollY.value - gridTop)
  const firstSongIndex = rel > 0 ? Math.floor(rel / ROW_H) * cols.value : -1
  // 卡片宽度动画的起点:列数变化前 cardW 即旧列宽
  const prevCardW = cardW.value

  const next: 1 | 2 = mobileCols.value === 2 ? 1 : 2
  const followConfig = next === configuredMobileCols.value
  mobileColsOverride.value = followConfig ? null : next
  try {
    const key = mobileColsKey()
    if (followConfig) localStorage.removeItem(key)
    else localStorage.setItem(key, String(next))
  } catch {
    /* 存储不可用时仅本次会话生效 */
  }
  show(`手机端已切换为${next === 2 ? '双列' : '单列'}`, 'success')

  await nextTick()
  // rows 重新切块、外层高度更新后,把视口对齐回原来的第一首歌
  if (grid && firstSongIndex >= 0) {
    window.scrollTo({ top: gridTop + Math.floor(firstSongIndex / cols.value) * ROW_H })
  }
  morphCardWidths(prevCardW, cardW.value)
}

/* ---------- 列数切换的卡片宽度动画 ----------
 * 行按 cols 重新切块,行 key 变化导致 DOM 重建,CSS transition/TransitionGroup 都无从附着
 * (虚拟滚动下 FLIP 不可行,同打乱顺序的处理思路)。但新旧宽度只是 cardW 的两个计算值,
 * 所以切换完成后对当前可见卡片统一跑一次 WAAPI「旧宽 → 新宽」:所有卡片(含重建的)
 * 同步 morph,不需要逐卡识别。单→双时卡片以旧宽(整行宽)为起点会横向超出网格,
 * 过渡期间给 gridRef 加 overflow:hidden 裁掉,避免横向滚动条闪现。 */
let colsMorphAnims: Animation[] = []
function morphCardWidths(from: number, to: number) {
  colsMorphAnims.forEach(a => a.cancel())
  colsMorphAnims = []
  const grid = gridRef.value
  if (!grid || !from || !to || from === to) return
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const cards = [...grid.querySelectorAll<HTMLElement>('.song-card')]
  if (!cards.length) return
  grid.style.overflow = 'hidden'
  colsMorphAnims = cards.map(el =>
    el.animate([{ width: `${from}px` }, { width: `${to}px` }], {
      duration: 300,
      easing: 'cubic-bezier(0.215, 0.61, 0.355, 1)' // --ease-out
    })
  )
  // cancel 也会让 finished 进入 settled,正常结束与中途打断都从这里恢复裁切
  Promise.allSettled(colsMorphAnims.map(a => a.finished)).then(() => {
    grid.style.overflow = ''
  })
}

const mobileColsTitle = computed(
  () =>
    `手机端布局:当前${mobileCols.value === 2 ? '双列' : '单列'},点击切换为${mobileCols.value === 2 ? '单列' : '双列'}`
)

const firstVisible = computed(() => {
  void rows.value.length
  void cols.value
  // 读取滚动位置建立响应式依赖:滚动时重算可视行
  void scrollY.value
  const el = gridRef.value
  if (!el) return 0
  const scrolled = -el.getBoundingClientRect().top
  const raw = Math.floor(scrolled / ROW_H) - OVERSCAN
  return Math.max(0, Math.min(raw, rows.value.length - 1))
})

const visibleRows = computed(() => {
  const count = Math.ceil(winH.value / ROW_H) + OVERSCAN * 2 + 1
  return rows.value.slice(firstVisible.value, firstVisible.value + count)
})

async function randomPick() {
  const pool = filtered.value
  if (!pool.length) {
    show('当前筛选条件下没有歌曲', 'error')
    return
  }
  const song = pool[Math.floor(Math.random() * pool.length)]
  const ok = await copy(formatOrder(song, meta.value))
  show(ok ? `选中《${song.title}》,口令已复制` : '复制失败,请手动复制', ok ? 'success' : 'error')
  highlightId.value = song.id
  setTimeout(() => {
    if (highlightId.value === song.id) highlightId.value = null
  }, 4000)
}

const showBackTop = computed(() => scrollY.value > winH.value * 0.6)

// 二维码:内容为当前主播页的完整地址
const showQr = ref(false)
const showImageModal = ref(false)
const qrUrl = computed(() => `${location.origin}/${streamerId.value}`)

// 站点 favicon:优先主播配置,缺省动态解析/头像,都没有则保留默认音符图标
watchEffect(() => {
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

/* ---------- 移动端紧凑筛选条:滚过原面板且向上滑动时出现 ---------- */
const mobilePanelRef = ref<HTMLElement | null>(null)
const lastScrollY = ref(0)
const scrollingUp = ref(false)

watch(scrollY, y => {
  const delta = y - lastScrollY.value
  if (Math.abs(delta) > 2) scrollingUp.value = delta < 0
  lastScrollY.value = y
})

const mobilePanelOutOfView = computed(() => {
  void scrollY.value
  const el = mobilePanelRef.value
  return el ? el.getBoundingClientRect().bottom < MOBILE_BAR_TOP : false
})

const showMobileBar = computed(() => mobilePanelOutOfView.value && scrollingUp.value)

function backToTop() {
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

/** 侧栏与页脚的数据说明:拉取过远端才显示更新日期 */
const dataMeta = computed(
  () => (updatedAt.value ? `数据更新于 ${updatedAt.value} · ` : '') + `共 ${songs.value.length} 首`
)
</script>

<template>
  <!-- 固定背景层:position:fixed 不随页面滚动。背景图来自主播 meta 配置 -->
  <div class="fixed inset-0 -z-10 bg-bg-base" aria-hidden="true">
    <img v-if="meta.bg?.mobile" :src="meta.bg.mobile" class="w-full h-full object-cover lg:hidden" alt="" />
    <img v-if="meta.bg?.desktop" :src="meta.bg.desktop" class="hidden w-full h-full object-cover lg:block" alt="" />
    <div class="absolute inset-0 bg-[rgb(var(--bg-scrim)/var(--bg-scrim-a))] backdrop-blur-4px"></div>
  </div>

  <LandingPage v-if="isLanding" />

  <div v-else class="min-h-screen">
    <!-- 移动端吸顶栏:标题+副标题两行(无副标题时 min-h 兜底 52px,与 MOBILE_BAR_TOP 对应) -->
    <div class="lg:hidden sticky top-0 z-50 bg-[rgb(var(--bg-card)/0.9)] backdrop-blur-xl border-b border-border">
      <div class="flex items-center justify-between gap-12px px-16px min-h-52px py-8px">
        <div class="flex items-center gap-8px min-w-0">
          <!-- 随唱片机节奏旋转;容器背景垫底、加载失败降级由 AvatarImage 统一处理 -->
          <AvatarImage
            :uid="meta.uid"
            :avatar="meta.avatar"
            :avatar-manual="meta.avatarManual"
            icon-class="text-14px"
            class="bar-avatar w-28px h-28px"
          />
          <div class="min-w-0">
            <h1 class="text-15px lh-20px font-bold text-text-primary truncate">{{ meta.title }}</h1>
            <p v-if="meta.subtitle" class="text-11px lh-14px mt-2px text-text-secondary truncate">
              {{ meta.subtitle }}
            </p>
          </div>
          <span v-if="dataStatus === 'ready'" class="shrink-0 text-12px text-text-secondary">
            共 {{ songs.length }} 首
          </span>
        </div>
        <div class="flex items-center gap-8px shrink-0">
          <!-- <button type="button" class="theme-toggle" title="生成图片歌单" @click="showImageModal = true">
            <div class="i-carbon-image"></div>
          </button> -->
          <!-- 手机端列数切换:主播配置定默认值,观众选择按主播 id 记在 localStorage -->
          <button
            v-if="isNarrow"
            type="button"
            class="theme-toggle"
            :title="mobileColsTitle"
            :aria-label="mobileColsTitle"
            @click="toggleMobileCols"
          >
            <div :class="mobileCols === 2 ? 'i-carbon-grid' : 'i-carbon-list'"></div>
          </button>
          <button type="button" class="theme-toggle" :title="themeTitle" @click="cycleMode">
            <div :class="themeIcon"></div>
          </button>
        </div>
      </div>
    </div>

    <div class="max-w-1720px mx-auto flex gap-24px p-16px md:p-24px">
      <!-- 桌面侧栏:sticky 列限高视口,筛选卡可收缩,tag 容器内部滚动(窗口过矮时不超出屏幕) -->
      <aside v-if="dataStatus === 'ready'" class="hidden lg:block w-300px shrink-0">
        <div class="sticky top-24px flex flex-col gap-24px max-h-[calc(100vh-48px)]">
          <div class="surface-card p-24px relative flex flex-col items-center shrink-0">
            <button
              type="button"
              class="theme-toggle absolute top-16px left-16px z-10"
              title="生成图片歌单"
              @click="showImageModal = true"
            >
              <div class="i-carbon-image"></div>
            </button>
            <button
              type="button"
              class="theme-toggle absolute top-16px right-56px z-10"
              title="生成二维码"
              @click="showQr = true"
            >
              <div class="i-carbon-qr-code"></div>
            </button>
            <button
              type="button"
              class="theme-toggle absolute top-16px right-16px"
              :title="themeTitle"
              @click="cycleMode"
            >
              <div :class="themeIcon"></div>
            </button>
            <RotatingDisc
              :avatar="meta.avatar"
              :uid="meta.uid"
              :avatar-manual="meta.avatarManual"
              :href="meta.liveUrl"
            />
            <h2 class="mt-12px text-18px lh-28px font-bold text-text-primary">{{ meta.title }}</h2>
            <p v-if="meta.subtitle" class="mt-8px text-13px text-text-secondary text-center px-8px">
              {{ meta.subtitle }}
            </p>
            <p class="mt-8px text-12px text-text-secondary">{{ dataMeta }}</p>
          </div>

          <div class="surface-card p-20px flex flex-col min-h-0 overflow-hidden">
            <FilterPanel
              class="min-h-0"
              :tags="tags"
              v-model:keyword="keyword"
              :selected-tag="selectedTag"
              :total="songs.length"
              :filtered-count="filtered.length"
              @toggle-tag="toggleTag"
              @shuffle="shuffle"
              @random="randomPick"
            />
          </div>
        </div>
      </aside>

      <main ref="mainEl" class="flex-1 min-w-0">
        <!-- 移动端筛选区:普通文档流,滚出视口后由紧凑吸顶条接管 -->
        <div v-if="dataStatus === 'ready'" ref="mobilePanelRef" class="lg:hidden mb-16px surface-card p-16px">
          <FilterPanel
            v-model:keyword="keyword"
            :tags="tags"
            :selected-tag="selectedTag"
            :total="songs.length"
            :filtered-count="filtered.length"
            @toggle-tag="toggleTag"
            @shuffle="shuffle"
            @random="randomPick"
          />
        </div>

        <!-- 主播不存在 -->
        <div v-if="dataStatus === 'not-found'" class="surface-card py-64px text-center">
          <p class="text-40px lh-none">🔍</p>
          <p class="mt-16px text-16px font-bold text-text-primary">没有找到主播「{{ streamerId }}」</p>
          <p class="mt-8px text-13px text-text-secondary">检查一下网址拼写,或返回首页查看已收录的主播</p>
          <a
            href="/"
            class="mt-16px inline-flex items-center h-36px px-16px rounded-xl bg-brand-soft text-brand-strong text-14px font-bold hover:opacity-80 transition-opacity"
          >
            返回首页
          </a>
        </div>

        <template v-else-if="dataStatus === 'ready'">
          <!-- 移动端紧凑筛选条:向下滚动隐藏,向上滑动出现 -->
          <Transition name="bar">
            <div
              v-if="showMobileBar"
              class="lg:hidden fixed left-0 right-0 z-40 bg-[rgb(var(--bg-card)/0.95)] backdrop-blur-xl border-b border-border"
              :style="{ top: `${MOBILE_BAR_TOP}px` }"
            >
              <MobileFilterBar
                v-model:keyword="keyword"
                :tags="tags"
                :selected-tag="selectedTag"
                @toggle-tag="toggleTag"
              />
            </div>
          </Transition>

          <!-- 虚拟滚动网格:外层撑起总高度,内层按滚动位置平移 -->
          <div
            ref="gridRef"
            class="relative"
            :class="{ 'grid-shuffling': shuffling }"
            :style="{ height: `${rows.length * ROW_H}px` }"
          >
            <div class="absolute left-0 right-0 top-0" :style="{ transform: `translateY(${firstVisible * ROW_H}px)` }">
              <div
                v-for="(row, ri) in visibleRows"
                :key="row[0].id"
                class="grid gap-16px mb-16px"
                :style="{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }"
              >
                <SongCard
                  v-for="(song, ci) in row"
                  :key="song.id"
                  v-bind="{
                    song,
                    no: numberById.get(song.id) ?? 0,
                    highlighted: song.id === highlightId,
                    cardWidth: cardW,
                    tagCounts: genreCounts,
                    style: { '--i': (ri * 2 + ci) % 8 }
                  }"
                  @order="orderSong"
                />
              </div>
            </div>
          </div>

          <div v-if="!filtered.length" class="surface-card py-64px text-center">
            <div class="i-carbon-music text-40px text-brand-light mx-auto"></div>
            <p class="mt-12px text-14px text-text-secondary">没有找到符合条件的歌曲</p>
            <button
              v-if="hasActiveFilters"
              type="button"
              class="mt-12px text-14px text-brand-strong font-bold bg-transparent border-none cursor-pointer hover:opacity-80"
              @click="clearFilters"
            >
              清除筛选条件
            </button>
          </div>

          <footer class="text-center px-16px pt-8px pb-32px text-12px text-text-secondary">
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
            <!-- 特别鸣谢单独一行:与制作信息同行时手机端会挤换行 -->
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

        <!-- 非默认主播数据加载中 -->
        <div v-if="dataStatus === 'loading'" class="surface-card py-64px text-center">
          <div class="i-carbon-music text-40px text-brand animate-pulse mx-auto"></div>
          <p class="mt-12px text-14px text-text-secondary">正在加载歌单…</p>
        </div>
      </main>
    </div>

    <!-- 回到顶部:滚动超过一屏后出现 -->
    <Transition name="toast">
      <button
        v-if="showBackTop && dataStatus === 'ready'"
        type="button"
        class="back-to-top"
        title="回到顶部"
        @click="backToTop"
      >
        <div class="i-carbon-arrow-up"></div>
      </button>
    </Transition>

    <!-- 二维码弹窗:主播展示给观众扫码进入 -->
    <QrModal
      :open="showQr"
      :url="qrUrl"
      :logo="resolveAvatar(meta)"
      :logo-fallback="meta.avatar"
      :title="meta.title"
      @close="showQr = false"
    />

    <!-- 图片歌单生成:配置项收在 Modal 里,入口在侧栏头像卡/移动端顶栏 -->
    <SonglistImageModal :open="showImageModal" :songs="songs" :meta="meta" @close="showImageModal = false" />

    <!-- Toast -->
    <div
      class="fixed bottom-24px left-1/2 -translate-x-1/2 z-100 flex flex-col items-center gap-8px pointer-events-none"
    >
      <TransitionGroup name="toast">
        <div
          v-for="t in toasts"
          :key="t.id"
          class="toast"
          :class="t.type === 'error' ? 'bg-error' : 'bg-[rgba(0,0,0,0.85)]'"
        >
          {{ t.text }}
        </div>
      </TransitionGroup>
    </div>
  </div>
</template>

<style scoped>
/* 移动端顶栏头像:与唱片机(RotatingDisc)同节奏旋转 */
.bar-avatar {
  animation: bar-disc-spin 12s linear infinite;
}
@keyframes bar-disc-spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .bar-avatar {
    animation: none;
  }
}
</style>
