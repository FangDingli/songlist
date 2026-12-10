<script setup lang="ts">
import {
  DEFAULT_OVERLAY_CONFIG,
  filterOverlaySongs,
  hexToRgba,
  isBlankOrUnknown,
  isHorizontalOverlay,
  normalizeOverlayConfig,
  resolveDisplayField,
  songLangs,
  songTags,
  type OverlayConfig
} from '@songlist/shared'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { ViewerSong } from './types'

const props = withDefaults(
  defineProps<{
    songs: ViewerSong[]
    config?: Partial<OverlayConfig>
    /** 暂停滚动（用于管理后台预览时细看样式） */
    paused?: boolean
    /** 空白字段占位文案（透传主播配置） */
    emptyFieldText?: string | null
    /** 当筛选后无歌曲时的提示文案 */
    emptyText?: string
  }>(),
  {
    config: () => ({}),
    paused: false,
    emptyFieldText: '',
    emptyText: '暂无符合条件的歌曲'
  }
)

interface DisplaySong {
  no: number
  title: string
  singer: string
  langs: string[]
  genres: string[]
  paidLabel: string
}

const cfg = computed<OverlayConfig>(() => normalizeOverlayConfig({ ...DEFAULT_OVERLAY_CONFIG, ...props.config }))
const isHorizontal = computed(() => isHorizontalOverlay(cfg.value.dir))

/** 提取付费徽标文案（优先 paid，兼容历史 sc 数值） */
function getPaidLabel(song: ViewerSong): string {
  const paid = song.paid?.trim()
  if (paid) return paid
  const sc = song.sc !== undefined && song.sc !== null ? String(song.sc).trim() : ''
  return sc && sc !== '0' ? `${sc}SC` : ''
}

const filteredSongs = computed(() =>
  filterOverlaySongs(props.songs, {
    paidFilter: cfg.value.paidFilter,
    lang: cfg.value.lang,
    genre: cfg.value.genre
  })
)

/** 仅在歌单内容、筛选条件或 shuffle 开关变化时生成展示顺序，避免调颜色/速度时列表跳动 */
const shuffleSeed = ref(1)
const orderedSongs = ref<DisplaySong[]>([])

function rebuildOrderedSongs() {
  const fallback = props.emptyFieldText?.trim() ?? ''
  const list: DisplaySong[] = filteredSongs.value.map((s, idx) => ({
    no: idx + 1,
    title: s.title,
    singer: resolveDisplayField(s.singer, fallback),
    langs: songLangs(s).filter(l => !isBlankOrUnknown(l)),
    genres: songTags(s).filter(g => !isBlankOrUnknown(g)),
    paidLabel: getPaidLabel(s)
  }))

  if (cfg.value.shuffle && list.length > 1) {
    // Fisher-Yates 洗牌
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      const tmp = list[i]!
      list[i] = list[j]!
      list[j] = tmp
    }
  }
  orderedSongs.value = list
}

watch(
  [filteredSongs, () => cfg.value.shuffle, () => props.emptyFieldText, shuffleSeed],
  () => {
    rebuildOrderedSongs()
  },
  { immediate: true }
)

/** 纵向模式下按列数打包为行，保证多列网格逐行无缝循环 */
const verticalRows = computed<DisplaySong[][]>(() => {
  const list = orderedSongs.value
  if (list.length === 0) return []
  const cols = cfg.value.cols
  if (cols <= 1) return list.map(item => [item])
  const rows: DisplaySong[][] = []
  for (let i = 0; i < list.length; i += cols) {
    rows.push(list.slice(i, i + cols))
  }
  return rows
})

const totalUnits = computed(() => (isHorizontal.value ? orderedSongs.value.length : verticalRows.value.length))

/* ---------- 虚拟循环无缝滚动引擎（规避 OBS CEF 超高合成层白屏/卡顿） ---------- */
const viewportRef = ref<HTMLElement | null>(null)
const trackRef = ref<HTMLElement | null>(null)

const viewportW = ref(380)
const viewportH = ref(600)
const headVirtual = ref(0)
const extraBuffer = ref(0)

// 反向滚动（down / right）保持顶部/左侧离屏缓冲，避免节点在视口边缘才临时插入
const PREPEND_BUFFER_PX = 32

// 直接驱动 trackRef.style.transform，避免每帧触发 Vue 重渲染；仅在虚拟头索引变化时更新 DOM
let offsetPx = 0

// 缓存每个逻辑单元的实际测量步长（含 gap，子像素精度），用于反向滚动初始估算
const unitStepCache = new Map<number, number>()
let avgUnitStep = 48

// 记录反向滚动刚触发的头部插入，待 Vue 同帧微任务挂载后用真实 DOM 尺寸做零误差校正
let pendingPrepend: {
  count: number
  estimatedTotalStep: number
  headAtPrepend: number
} | null = null

function mod(n: number, m: number): number {
  if (m <= 0) return 0
  return ((n % m) + m) % m
}

function applyTrackTransform() {
  const track = trackRef.value
  if (!track) return
  const px = Math.round(offsetPx * 100) / 100
  track.style.transform = isHorizontal.value ? `translate3d(${-px}px, 0, 0)` : `translate3d(0, ${-px}px, 0)`
}

function measureUnitStep(track: HTMLElement, childIndex: number): number {
  const current = track.children[childIndex] as HTMLElement | undefined
  if (!current) return 0
  const next = track.children[childIndex + 1] as HTMLElement | undefined
  const currRect = current.getBoundingClientRect()
  if (next) {
    const nextRect = next.getBoundingClientRect()
    const step = isHorizontal.value ? nextRect.left - currRect.left : nextRect.top - currRect.top
    if (step > 0) return step
  }
  const size = isHorizontal.value ? currRect.width : currRect.height
  return size > 0 ? size + cfg.value.gap : 0
}

function recordUnitStep(unitIndex: number, step: number) {
  if (step <= 0) return
  unitStepCache.set(unitIndex, step)
  avgUnitStep = avgUnitStep * 0.8 + step * 0.2
}

const estimatedUnitSize = computed(() => {
  if (isHorizontal.value) {
    return Math.max(96, Math.round(cfg.value.size * 7))
  }
  const hasSecondLine = cfg.value.showSinger || cfg.value.showLang || cfg.value.showGenre
  const baseTextH = cfg.value.size * cfg.value.lineHeight + (hasSecondLine ? cfg.value.subSize * 1.35 + 4 : 0)
  const cardPad = cfg.value.bgMode === 'card' ? 18 : 2
  return Math.max(14, Math.round(baseTextH + cardPad))
})

function resetScrollState() {
  headVirtual.value = 0
  offsetPx = 0
  pendingPrepend = null
  extraBuffer.value = 0
  unitStepCache.clear()
  avgUnitStep = Math.max(16, estimatedUnitSize.value + cfg.value.gap)
  applyTrackTransform()
}

const renderCount = computed(() => {
  if (totalUnits.value === 0) return 0
  const span = isHorizontal.value ? viewportW.value : viewportH.value
  const step = Math.max(14, estimatedUnitSize.value + cfg.value.gap)
  const needed = Math.ceil(span / step) + 8 + extraBuffer.value
  const cap = isHorizontal.value ? 80 : 120
  return Math.min(cap, Math.max(8, needed))
})

interface RenderedVerticalRow {
  virtualIndex: number
  unitIndex: number
  songs: DisplaySong[]
}

interface RenderedHorizontalItem {
  virtualIndex: number
  unitIndex: number
  song: DisplaySong
}

const renderedVerticalRows = computed<RenderedVerticalRow[]>(() => {
  if (isHorizontal.value || verticalRows.value.length === 0) return []
  const len = verticalRows.value.length
  const out: RenderedVerticalRow[] = []
  for (let i = 0; i < renderCount.value; i++) {
    const vIdx = headVirtual.value + i
    const uIdx = mod(vIdx, len)
    out.push({ virtualIndex: vIdx, unitIndex: uIdx, songs: verticalRows.value[uIdx]! })
  }
  return out
})

const renderedHorizontalItems = computed<RenderedHorizontalItem[]>(() => {
  if (!isHorizontal.value || orderedSongs.value.length === 0) return []
  const len = orderedSongs.value.length
  const out: RenderedHorizontalItem[] = []
  for (let i = 0; i < renderCount.value; i++) {
    const vIdx = headVirtual.value + i
    const uIdx = mod(vIdx, len)
    out.push({ virtualIndex: vIdx, unitIndex: uIdx, song: orderedSongs.value[uIdx]! })
  }
  return out
})

/** 确认当前渲染总长度已足够覆盖视口 + 顶部缓冲 + 尾部缓冲，不足时动态补槽 */
function ensureTrackCoverage() {
  const track = trackRef.value
  if (!track || totalUnits.value === 0) return
  const contentSpan = isHorizontal.value ? track.scrollWidth : track.scrollHeight
  const targetSpan = (isHorizontal.value ? viewportW.value : viewportH.value) + Math.ceil(Math.max(0, offsetPx)) + 320
  const maxExtra = isHorizontal.value ? 64 : 96
  if (contentSpan > 0 && contentSpan < targetSpan && extraBuffer.value < maxExtra) {
    extraBuffer.value = Math.min(maxExtra, extraBuffer.value + 4)
  }
}

// 反向滚动头部插入 DOM 后，在同一帧浏览器绘制前用真实 DOM 间距校正 offsetPx，彻底消除闪烁与跳动
watch(
  headVirtual,
  () => {
    const pending = pendingPrepend
    if (!pending) return
    pendingPrepend = null
    if (pending.headAtPrepend !== headVirtual.value) return
    const track = trackRef.value
    if (!track) return

    const first = track.children[0] as HTMLElement | undefined
    const anchor = track.children[pending.count] as HTMLElement | undefined
    if (!first || !anchor) return

    const firstRect = first.getBoundingClientRect()
    const anchorRect = anchor.getBoundingClientRect()
    const actualTotalStep = isHorizontal.value ? anchorRect.left - firstRect.left : anchorRect.top - firstRect.top
    if (actualTotalStep <= 0) return

    const len = totalUnits.value
    if (len > 0) {
      for (let i = 0; i < pending.count; i++) {
        const step = measureUnitStep(track, i)
        if (step > 0) recordUnitStep(mod(headVirtual.value + i, len), step)
      }
    }

    offsetPx += actualTotalStep - pending.estimatedTotalStep
    applyTrackTransform()
  },
  { flush: 'post' }
)

watch(
  trackRef,
  () => {
    applyTrackTransform()
  },
  { flush: 'post' }
)

let rafId = 0
let lastTs = 0
let coverageCheckFrame = 0

function tick(ts: number) {
  rafId = requestAnimationFrame(tick)
  if (lastTs === 0) {
    lastTs = ts
    return
  }
  const dt = Math.min((ts - lastTs) / 1000, 0.05)
  lastTs = ts

  if (props.paused || totalUnits.value === 0) return

  // 定期检查轨道总长度是否铺满（避免视口拉宽或超短歌名时尾部出现空洞）
  coverageCheckFrame += 1
  if (coverageCheckFrame >= 15) {
    coverageCheckFrame = 0
    ensureTrackCoverage()
  }

  const delta = dt * cfg.value.speed
  const forward = cfg.value.dir === 'up' || cfg.value.dir === 'left'

  if (forward) {
    offsetPx += delta
    const track = trackRef.value
    if (track) {
      let popped = 0
      while (popped < 5) {
        const step = measureUnitStep(track, popped)
        if (step <= 0 || offsetPx < step) break
        const uIdx = mod(headVirtual.value + popped, totalUnits.value)
        recordUnitStep(uIdx, step)
        offsetPx -= step
        popped += 1
      }
      if (popped > 0) {
        headVirtual.value += popped
      }
    }
    applyTrackTransform()
  } else {
    offsetPx -= delta
    if (!pendingPrepend && offsetPx < PREPEND_BUFFER_PX) {
      let count = 0
      let estTotal = 0
      let nextHead = headVirtual.value
      while (offsetPx + estTotal < PREPEND_BUFFER_PX && count < 5) {
        nextHead -= 1
        const prevIdx = mod(nextHead, totalUnits.value)
        const estStep = unitStepCache.get(prevIdx) ?? Math.max(16, avgUnitStep)
        estTotal += estStep
        count += 1
      }
      if (count > 0) {
        offsetPx += estTotal
        pendingPrepend = {
          count,
          estimatedTotalStep: estTotal,
          headAtPrepend: nextHead
        }
        headVirtual.value = nextHead
      }
    }
    applyTrackTransform()
  }
}

let resizeObserver: ResizeObserver | null = null

function updateViewportMetrics() {
  const el = viewportRef.value
  if (!el) return
  const w = el.clientWidth
  const h = el.clientHeight
  if (w > 0) viewportW.value = w
  if (h > 0) viewportH.value = h
  unitStepCache.clear()
  nextTick(() => {
    applyTrackTransform()
    ensureTrackCoverage()
  })
}

onMounted(() => {
  updateViewportMetrics()
  if (typeof ResizeObserver !== 'undefined' && viewportRef.value) {
    resizeObserver = new ResizeObserver(() => {
      updateViewportMetrics()
    })
    resizeObserver.observe(viewportRef.value)
  }
  lastTs = 0
  rafId = requestAnimationFrame(tick)
})

onBeforeUnmount(() => {
  if (rafId) cancelAnimationFrame(rafId)
  resizeObserver?.disconnect()
  resizeObserver = null
})

// 方向、列数、间距、字体大小或歌曲集发生变化时重置偏移与尺寸缓存
watch(
  [
    () => cfg.value.dir,
    () => cfg.value.cols,
    () => cfg.value.gap,
    () => cfg.value.size,
    () => cfg.value.subSize,
    () => cfg.value.weight,
    () => cfg.value.lineHeight,
    () => cfg.value.font,
    () => cfg.value.bgMode,
    () => cfg.value.showSinger,
    () => cfg.value.showPaid,
    () => cfg.value.showIndex,
    () => cfg.value.showLang,
    () => cfg.value.showGenre,
    orderedSongs
  ],
  () => {
    resetScrollState()
    nextTick(ensureTrackCoverage)
  }
)

// 仅影响描边外扩留白时清理步长缓存，不打断当前滚动位置
watch(
  () => cfg.value.strokeWidth,
  () => {
    unitStepCache.clear()
  }
)

/* ---------- 派生样式 ---------- */
const fontFamilyCss = computed(() => {
  const fallback =
    "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans SC', sans-serif"
  if (!cfg.value.font) return fallback
  return `'${cfg.value.font}', ${fallback}`
})

const activeStrokeWidth = computed(() => {
  const { strokeWidth, effect, effectSize } = cfg.value
  return strokeWidth > 0 ? strokeWidth : effect === 'stroke' ? effectSize : 0
})

const textEffectStyle = computed((): Record<string, string> => {
  const { strokeWidth, strokeColor, effect, effectColor, effectSize } = cfg.value
  const style: Record<string, string> = {}

  // 支持独立描边与柔和阴影自由叠加，同时兼容历史仅传 effect=stroke 的 URL
  const activeStrokeW = activeStrokeWidth.value
  const activeStrokeColor = strokeWidth > 0 ? strokeColor : effectColor
  if (activeStrokeW > 0) {
    style.WebkitTextStroke = `${activeStrokeW * 2}px ${activeStrokeColor}`
    style.paintOrder = 'stroke fill'
  }

  if (effect === 'shadow') {
    const blur = Math.round(effectSize * 2.4)
    style.textShadow = `0 ${effectSize}px ${blur}px ${effectColor}, 0 1px ${Math.max(1, effectSize)}px ${effectColor}`
  } else if (effect === 'stroke' && strokeWidth === 0) {
    style.textShadow = `0 1px ${Math.max(2, effectSize * 1.6)}px rgba(0, 0, 0, 0.45)`
  }

  return style
})

const rootStyle = computed<Record<string, string>>(() => {
  const c = cfg.value
  // 描边向外扩展会超出文字盒模型，预留水平/垂直安全留白避免左对齐或右对齐时被视口边缘裁切
  const strokePad = activeStrokeWidth.value > 0 ? Math.ceil(activeStrokeWidth.value) + 2 : 0
  const base: Record<string, string> = {
    fontFamily: fontFamilyCss.value,
    padding: `${c.padding}px`,
    '--ov-color': c.color,
    '--ov-sub-color': c.subColor,
    '--ov-accent': c.accentColor,
    '--ov-accent-soft': hexToRgba(c.accentColor, 20),
    '--ov-accent-border': hexToRgba(c.accentColor, 48),
    '--ov-size': `${c.size}px`,
    '--ov-sub-size': `${c.subSize}px`,
    '--ov-weight': String(c.weight),
    '--ov-lh': String(c.lineHeight),
    '--ov-gap': `${c.gap}px`,
    '--ov-radius': `${c.radius}px`,
    '--ov-stroke-pad': `${strokePad}px`,
    '--ov-card-bg': hexToRgba(c.bgColor, c.bgOpacity)
  }

  if (c.bgMode === 'panel') {
    base.backgroundColor = hexToRgba(c.bgColor, c.bgOpacity)
    base.borderRadius = `${c.radius}px`
    base.border = '1px solid rgba(255, 255, 255, 0.12)'
  }

  return base
})

const viewportMaskStyle = computed((): Record<string, string> => {
  const fade = cfg.value.fade
  const style: Record<string, string> = {}
  if (fade <= 0) return style
  const dir = isHorizontal.value ? 'to right' : 'to bottom'
  const mask = `linear-gradient(${dir}, transparent 0px, #000 ${fade}px, #000 calc(100% - ${fade}px), transparent 100%)`
  style.maskImage = mask
  style.WebkitMaskImage = mask
  return style
})

const alignClass = computed(() => {
  if (cfg.value.align === 'center') return 'ov-align-center'
  if (cfg.value.align === 'right') return 'ov-align-right'
  return 'ov-align-left'
})

const isBottomHeader = computed(() => Boolean(cfg.value.header) && cfg.value.headerPos === 'bottom')
const rootLayoutClass = computed(() =>
  isHorizontal.value && !isBottomHeader.value ? 'ov-root-horizontal' : 'ov-root-vertical'
)

function reshuffle() {
  shuffleSeed.value += 1
}

defineExpose({ reshuffle })
</script>

<template>
  <div class="ov-root" :class="[rootLayoutClass, cfg.bgMode === 'card' ? 'ov-mode-card' : '']" :style="rootStyle">
    <!-- 顶部 / 左侧固定提示头 -->
    <div
      v-if="cfg.header && !isBottomHeader"
      class="ov-header"
      :class="isHorizontal ? 'ov-header-horizontal' : 'ov-header-vertical'"
    >
      <span class="ov-header-dot" />
      <span class="ov-header-text" :style="textEffectStyle">{{ cfg.header }}</span>
    </div>

    <!-- 空态 -->
    <div v-if="totalUnits === 0" class="ov-empty" :style="textEffectStyle">
      {{ emptyText }}
    </div>

    <!-- 滚动视口 -->
    <div v-else ref="viewportRef" class="ov-viewport" :style="viewportMaskStyle">
      <!-- 纵向无缝轨道 -->
      <div v-if="!isHorizontal" ref="trackRef" class="ov-track ov-track-vertical">
        <div
          v-for="row in renderedVerticalRows"
          :key="row.virtualIndex"
          class="ov-v-row"
          :style="{ gridTemplateColumns: `repeat(${cfg.cols}, minmax(0, 1fr))` }"
        >
          <div
            v-for="song in row.songs"
            :key="song.no"
            class="ov-item ov-item-vertical"
            :class="[alignClass, cfg.bgMode === 'card' ? 'ov-item-card' : '']"
          >
            <div class="ov-title-line">
              <span v-if="cfg.showIndex" class="ov-index" :style="textEffectStyle">
                {{ String(song.no).padStart(2, '0') }}
              </span>
              <span class="ov-title" :style="textEffectStyle">{{ song.title }}</span>
              <span v-if="cfg.showPaid && song.paidLabel" class="ov-paid-badge">
                {{ song.paidLabel }}
              </span>
            </div>

            <div
              v-if="
                (cfg.showSinger && song.singer) ||
                (cfg.showLang && song.langs.length > 0) ||
                (cfg.showGenre && song.genres.length > 0)
              "
              class="ov-sub-line"
            >
              <span v-if="cfg.showSinger && song.singer" class="ov-singer" :style="textEffectStyle">
                {{ song.singer }}
              </span>
              <template v-if="cfg.showLang">
                <span v-for="l in song.langs" :key="`l-${l}`" class="ov-tag">{{ l }}</span>
              </template>
              <template v-if="cfg.showGenre">
                <span v-for="g in song.genres.slice(0, 3)" :key="`g-${g}`" class="ov-tag">{{ g }}</span>
              </template>
            </div>
          </div>
        </div>
      </div>

      <!-- 横向无缝轨道 -->
      <div v-else ref="trackRef" class="ov-track ov-track-horizontal">
        <div
          v-for="entry in renderedHorizontalItems"
          :key="entry.virtualIndex"
          class="ov-item ov-item-horizontal"
          :class="cfg.bgMode === 'card' ? 'ov-item-card' : ''"
        >
          <span v-if="cfg.showIndex" class="ov-index" :style="textEffectStyle">
            {{ String(entry.song.no).padStart(2, '0') }}
          </span>
          <span class="ov-title" :style="textEffectStyle">{{ entry.song.title }}</span>
          <span v-if="cfg.showSinger && entry.song.singer" class="ov-singer ov-singer-inline" :style="textEffectStyle">
            - {{ entry.song.singer }}
          </span>
          <span v-if="cfg.showPaid && entry.song.paidLabel" class="ov-paid-badge">
            {{ entry.song.paidLabel }}
          </span>
          <template v-if="cfg.showLang">
            <span v-for="l in entry.song.langs" :key="`hl-${l}`" class="ov-tag">{{ l }}</span>
          </template>
          <template v-if="cfg.showGenre">
            <span v-for="g in entry.song.genres.slice(0, 2)" :key="`hg-${g}`" class="ov-tag">{{ g }}</span>
          </template>
        </div>
      </div>
    </div>

    <!-- 底部固定提示栏（纵向与横向跑马灯均支持置于底部） -->
    <div v-if="cfg.header && isBottomHeader" class="ov-header ov-header-bottom">
      <span class="ov-header-dot" />
      <span class="ov-header-text" :style="textEffectStyle">{{ cfg.header }}</span>
    </div>
  </div>
</template>

<style scoped>
.ov-root {
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  overflow: hidden;
  display: flex;
  background: transparent;
  user-select: none;
  -webkit-font-smoothing: antialiased;
}

.ov-root-vertical {
  flex-direction: column;
}

.ov-root-horizontal {
  flex-direction: row;
  align-items: center;
}

.ov-header {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--ov-color);
  font-size: max(12px, calc(var(--ov-sub-size) * 1.02));
  font-weight: 600;
  line-height: 1.35;
}

.ov-header-vertical {
  margin-bottom: 10px;
  padding-bottom: 8px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.16);
}

.ov-header-bottom {
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px solid rgba(255, 255, 255, 0.16);
}

.ov-header-horizontal {
  margin-right: 16px;
  padding-right: 14px;
  border-right: 1px solid rgba(255, 255, 255, 0.2);
  white-space: nowrap;
}

.ov-header-dot {
  width: 8px;
  height: 8px;
  border-radius: 9999px;
  background-color: var(--ov-accent);
  flex-shrink: 0;
}

.ov-header-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding-inline: var(--ov-stroke-pad);
}

.ov-empty {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--ov-sub-color);
  font-size: var(--ov-sub-size);
  opacity: 0.85;
}

.ov-viewport {
  flex: 1;
  min-width: 0;
  min-height: 0;
  position: relative;
  overflow: hidden;
}

.ov-track {
  will-change: transform;
}

.ov-track-vertical {
  display: flex;
  flex-direction: column;
  gap: var(--ov-gap);
  width: 100%;
  box-sizing: border-box;
  padding-inline: var(--ov-stroke-pad);
}

.ov-track-horizontal {
  display: inline-flex;
  flex-direction: row;
  align-items: center;
  gap: var(--ov-gap);
  height: 100%;
  box-sizing: border-box;
  padding-block: var(--ov-stroke-pad);
  white-space: nowrap;
}

.ov-v-row {
  display: grid;
  gap: var(--ov-gap);
  width: 100%;
}

.ov-item {
  min-width: 0;
  box-sizing: border-box;
}

.ov-item-vertical {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.ov-item-horizontal {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.ov-item-card {
  background-color: var(--ov-card-bg);
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: var(--ov-radius);
  padding: 8px 12px;
}

.ov-item-horizontal.ov-item-card {
  padding: 5px 12px;
}

.ov-align-left {
  align-items: flex-start;
  text-align: left;
}

.ov-align-center {
  align-items: center;
  text-align: center;
}

.ov-align-right {
  align-items: flex-end;
  text-align: right;
}

.ov-title-line {
  display: inline-flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px;
  max-width: 100%;
}

.ov-align-center .ov-title-line,
.ov-align-center .ov-sub-line {
  justify-content: center;
}

.ov-align-right .ov-title-line,
.ov-align-right .ov-sub-line {
  justify-content: flex-end;
}

.ov-index {
  font-variant-numeric: tabular-nums;
  font-size: var(--ov-sub-size);
  font-weight: 600;
  color: var(--ov-sub-color);
  opacity: 0.78;
}

.ov-title {
  color: var(--ov-color);
  font-size: var(--ov-size);
  font-weight: var(--ov-weight);
  line-height: var(--ov-lh);
  word-break: break-word;
}

.ov-sub-line {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  max-width: 100%;
}

.ov-singer {
  color: var(--ov-sub-color);
  font-size: var(--ov-sub-size);
  line-height: 1.3;
}

.ov-singer-inline {
  opacity: 0.92;
}

.ov-paid-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: 9999px;
  font-size: max(11px, calc(var(--ov-sub-size) * 0.85));
  font-weight: 700;
  line-height: 1.35;
  color: var(--ov-accent);
  background-color: var(--ov-accent-soft);
  border: 1px solid var(--ov-accent-border);
  white-space: nowrap;
}

.ov-tag {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 4px;
  font-size: max(10px, calc(var(--ov-sub-size) * 0.82));
  line-height: 1.35;
  color: var(--ov-sub-color);
  background-color: rgba(255, 255, 255, 0.12);
  border: 1px solid rgba(255, 255, 255, 0.16);
  white-space: nowrap;
}
</style>
