<script setup lang="ts">
import { computed, ref } from 'vue'
import { isBlankOrUnknown, resolveDisplayField, songTags, type ViewerSong } from './types'

const props = withDefaults(
  defineProps<{
    song: ViewerSong
    /** 当前列表展示序号（从 1 起） */
    no: number
    /** 暗黑模式（用于曲风标签适配亮/暗双套柔和色板） */
    dark?: boolean
    /** 卡片实际宽度（px，由虚拟滚动网格算出，0 表示首帧尚未测量） */
    cardWidth?: number
    /** 全站曲风计数：标签按出现次数降序排列 */
    tagCounts?: Map<string, number>
    /** 随机点歌命中脉冲高亮 */
    highlighted?: boolean
    /** 预览选中态 */
    selected?: boolean
    /** 刚完成复制的短暂反馈态 */
    copied?: boolean
    /** 弹窗内嵌预览时直接展开备注行（普通网格卡片保持固定 96px 高度、悬浮展示备注） */
    inlineRemark?: boolean
    /** 未填写字段（歌手/语种/曲风）的占位文案；为空时留空不显示 */
    emptyFieldText?: string | null
  }>(),
  {
    dark: false,
    cardWidth: 0,
    highlighted: false,
    selected: false,
    copied: false,
    inlineRemark: false,
    emptyFieldText: ''
  }
)

const emit = defineEmits<{
  order: [song: ViewerSong]
}>()

/** 付费标记文案：优先 paid，兼容历史 sc 数值 */
const paidLabel = computed(() => {
  const paid = props.song.paid?.trim()
  if (paid) return paid
  const sc = props.song.sc !== undefined && props.song.sc !== null ? String(props.song.sc).trim() : ''
  return sc && sc !== '0' ? `${sc}SC` : ''
})
const hasPaid = computed(() => Boolean(paidLabel.value))

const videoUrl = computed(() => {
  const bv = props.song.video?.trim()
  if (!bv) return ''
  return /^https?:\/\//i.test(bv) ? bv : `https://www.bilibili.com/video/${bv}`
})

const remark = computed(() => props.song.remark?.trim() ?? '')
const remarkOpen = ref(false)

function handleOrder() {
  remarkOpen.value = false
  emit('order', props.song)
}

/** 亮/暗双套清透柔粉彩标签色板 */
const LIGHT_TAG_PALETTE = [
  { bg: 'rgba(22, 119, 255, 0.10)', fg: '#0958D9' },
  { bg: 'rgba(139, 92, 246, 0.11)', fg: '#6D28D9' },
  { bg: 'rgba(6, 182, 212, 0.11)', fg: '#0E7490' },
  { bg: 'rgba(16, 185, 129, 0.11)', fg: '#047857' },
  { bg: 'rgba(236, 72, 153, 0.11)', fg: '#BE185D' },
  { bg: 'rgba(249, 115, 22, 0.11)', fg: '#C2410C' },
  { bg: 'rgba(79, 70, 229, 0.10)', fg: '#3730A3' },
  { bg: 'rgba(132, 204, 22, 0.13)', fg: '#4D7C0F' }
] as const

const DARK_TAG_PALETTE = [
  { bg: 'rgba(56, 189, 248, 0.16)', fg: '#7DD3FC' },
  { bg: 'rgba(167, 139, 250, 0.18)', fg: '#C4B5FD' },
  { bg: 'rgba(45, 212, 191, 0.16)', fg: '#5EEAD4' },
  { bg: 'rgba(74, 222, 128, 0.16)', fg: '#86EFAC' },
  { bg: 'rgba(244, 114, 182, 0.18)', fg: '#F9A8D4' },
  { bg: 'rgba(251, 146, 60, 0.18)', fg: '#FDBA74' },
  { bg: 'rgba(129, 140, 248, 0.18)', fg: '#A5B4FC' },
  { bg: 'rgba(190, 242, 100, 0.16)', fg: '#BEF264' }
] as const

function tagStyle(key: string) {
  let hash = 0
  for (const ch of key) hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0
  const palette = props.dark ? DARK_TAG_PALETTE : LIGHT_TAG_PALETTE
  const c = palette[hash % palette.length]!
  return {
    backgroundColor: c.bg,
    color: c.fg
  }
}

const allTags = computed(() => {
  const tags = songTags(props.song).filter(t => !isBlankOrUnknown(t))
  const counts = props.tagCounts
  if (!counts) return tags
  return tags
    .map((tag, i) => ({ tag, i, count: counts.get(tag) ?? 0 }))
    .sort((a, b) => b.count - a.count || a.i - b.i)
    .map(x => x.tag)
})

const fallbackPlaceholder = computed(() => props.emptyFieldText?.trim() ?? '')
const displaySinger = computed(() => resolveDisplayField(props.song.singer, fallbackPlaceholder.value))
const displayLang = computed(() => resolveDisplayField(props.song.lang, fallbackPlaceholder.value))
const isPlaceholderLang = computed(() => isBlankOrUnknown(props.song.lang) && Boolean(displayLang.value))
const emptyTagLabel = computed(() => (allTags.value.length === 0 ? fallbackPlaceholder.value : ''))

const MAX_TAGS = 8
const CARD_INSET = 38
const ROW_GAP = 8
const TAG_GAP = 6
const TAG_PAD = 16
const MORE_W = 34

function tagWidth(tag: string) {
  let w = 0
  for (const ch of tag) w += (ch.codePointAt(0) ?? 0) > 0xff ? 12.5 : 7.5
  return Math.ceil(w + TAG_PAD + 2)
}

const tagLayout = computed(() => {
  const all = allTags.value
  const w = props.cardWidth ?? 0
  if (!w) return { tags: all.slice(0, 2), rest: Math.max(0, all.length - 2), maxWidth: 112 }

  const inner = Math.max(0, w - CARD_INSET)
  const maxTagZone = Math.max(76, Math.floor(inner * 0.62))
  const fit = (budget: number) => {
    let used = 0
    let n = 0
    for (const tag of all.slice(0, MAX_TAGS)) {
      const tw = tagWidth(tag) + (n ? TAG_GAP : 0)
      if (used + tw > budget) break
      used += tw
      n++
    }
    return n
  }
  const plainBudget = maxTagZone - ROW_GAP
  if (fit(plainBudget) === all.length) {
    return { tags: all, rest: 0, maxWidth: Math.max(0, plainBudget) }
  }
  const budget = Math.max(0, maxTagZone - ROW_GAP - MORE_W - TAG_GAP)
  const n = fit(budget)
  return { tags: all.slice(0, n), rest: all.length - n, maxWidth: budget }
})
</script>

<template>
  <div
    class="vsc-card"
    :class="{
      'vsc-paid-card': hasPaid,
      'vsc-selected': selected,
      'vsc-highlighted': highlighted,
      'vsc-copied': copied,
      'vsc-remark-open': remarkOpen,
      'vsc-auto-height': inlineRemark
    }"
    role="button"
    tabindex="0"
    @click="handleOrder"
    @keydown.enter.prevent="handleOrder"
    @keydown.space.prevent="handleOrder"
  >
    <!-- 通透装饰大编号水印（hover 轻染主题色） -->
    <span class="vsc-no" aria-hidden="true">{{ String(no).padStart(2, '0') }}</span>

    <div class="vsc-body">
      <!-- 第一行：歌名 + 语种 / 付费 / 歌切 / 备注角标 -->
      <div class="vsc-row-top">
        <h3 class="vsc-title" :title="song.title">{{ song.title }}</h3>
        <div class="vsc-meta">
          <span v-if="displayLang" class="vsc-lang" :class="{ 'vsc-lang-placeholder': isPlaceholderLang }">
            {{ displayLang }}
          </span>
          <span v-if="paidLabel" class="vsc-paid" :title="`付费点歌：${paidLabel}`">
            <span class="vsc-paid-dot" aria-hidden="true" />
            <span>{{ paidLabel }}</span>
          </span>
          <a
            v-if="videoUrl"
            :href="videoUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="vsc-video"
            title="观看 B 站歌曲切片"
            aria-label="观看 B 站歌曲切片"
            @click.stop
          >
            <svg viewBox="0 0 24 24" class="vsc-ico" fill="currentColor" aria-hidden="true">
              <path d="M8 5.5v13l11-6.5-11-6.5z" />
            </svg>
          </a>
          <button
            v-if="remark && !inlineRemark"
            type="button"
            class="vsc-remark-btn"
            :title="`备注：${remark}`"
            aria-label="查看备注"
            @click.stop="remarkOpen = !remarkOpen"
          >
            <svg
              viewBox="0 0 24 24"
              class="vsc-ico"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="9" />
              <line x1="12" y1="16" x2="12" y2="12" />
              <line x1="12" y1="8" x2="12.01" y2="8" />
            </svg>
          </button>
        </div>
      </div>

      <!-- 第二行：歌手 + 柔粉彩胶囊曲风标签 -->
      <div class="vsc-row-bottom">
        <p class="vsc-singer" :title="displaySinger">{{ displaySinger }}</p>

        <div class="vsc-tags-wrap" :title="allTags.join('、')">
          <div
            v-if="tagLayout.tags.length > 0"
            class="vsc-tags"
            :style="cardWidth ? { maxWidth: `${tagLayout.maxWidth}px` } : undefined"
          >
            <span v-for="tag in tagLayout.tags" :key="tag" class="vsc-tag" :style="tagStyle(tag)">
              {{ tag }}
            </span>
          </div>
          <span v-else-if="emptyTagLabel" class="vsc-tag vsc-tag-more">
            {{ emptyTagLabel }}
          </span>
          <span v-if="tagLayout.rest > 0" class="vsc-tag vsc-tag-more" :title="`全部曲风：${allTags.join('、')}`">
            +{{ tagLayout.rest }}
          </span>
        </div>
      </div>

      <!-- 内嵌备注（仅歌曲编辑弹窗实时预览使用） -->
      <div v-if="inlineRemark && remark" class="vsc-inline-remark">备注：{{ remark }}</div>
    </div>

    <!-- Hover / 复制居中磨砂柔光提示层（圆角自裁，不压住右下标签；歌切与备注角标浮于上方仍可直接点击） -->
    <span class="vsc-hover-overlay" aria-hidden="true">
      <span class="vsc-hover-chip">
        <svg
          v-if="copied"
          viewBox="0 0 24 24"
          class="vsc-pill-ico"
          fill="none"
          stroke="currentColor"
          stroke-width="2.5"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <polyline points="20 6 9 17 4 12" />
        </svg>
        <svg
          v-else
          viewBox="0 0 24 24"
          class="vsc-pill-ico"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <rect x="9" y="9" width="13" height="13" rx="2" />
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
        </svg>
        <span>{{ copied ? '已复制点歌口令' : '点击复制点歌口令' }}</span>
      </span>
    </span>

    <!-- 随机点歌命中的柔光呼吸描边 -->
    <span v-if="highlighted" class="vsc-pulse-ring" aria-hidden="true" />

    <!-- 悬浮磨砂备注面板（绝对定位，不改变虚拟滚动行高） -->
    <div v-if="remark && !inlineRemark" class="vsc-remark-pop">
      <span class="vsc-remark-label">备注</span>
      <span>{{ remark }}</span>
    </div>
  </div>
</template>

<style scoped>
.vsc-card {
  position: relative;
  width: 100%;
  height: 90px;
  box-sizing: border-box;
  padding: 15px 18px;
  border-radius: 16px;
  background-color: rgb(var(--v-bg-card, 255 255 255) / var(--v-card-alpha, 0.95));
  backdrop-filter: blur(14px) saturate(150%);
  -webkit-backdrop-filter: blur(14px) saturate(150%);
  border: 1px solid var(--v-card-border, rgba(255, 255, 255, 0.9));
  box-shadow:
    0 3px 14px -4px rgb(var(--v-brand, 22 119 255) / 0.08),
    0 1px 2px rgba(15, 23, 42, 0.03),
    inset 0 1px 0 var(--v-glass-highlight, rgba(255, 255, 255, 0.94));
  text-align: left;
  cursor: pointer;
  user-select: none;
  display: flex;
  flex-direction: column;
  justify-content: center;
  transition:
    transform 0.2s cubic-bezier(0.215, 0.61, 0.355, 1),
    box-shadow 0.2s cubic-bezier(0.215, 0.61, 0.355, 1),
    border-color 0.2s ease,
    background-color 0.2s ease;
}

.vsc-auto-height {
  height: auto;
  min-height: 90px;
}

/* 付费曲目：柔美暖玫瑰金边缘光晕 + 极淡右上暖光渐变 */
.vsc-paid-card {
  border-color: rgb(var(--v-paid-ring, 244 63 94) / 0.38);
  background-image: radial-gradient(
    190px circle at 100% 0%,
    rgb(var(--v-paid-ring, 244 63 94) / 0.11),
    transparent 68%
  );
}

.vsc-card:hover {
  transform: translateY(-2px);
  border-color: rgb(var(--v-brand, 22 119 255) / 0.48);
  box-shadow:
    0 14px 30px -8px rgb(var(--v-brand, 22 119 255) / 0.28),
    0 3px 10px rgba(15, 23, 42, 0.05),
    inset 0 1px 0 var(--v-glass-highlight, rgba(255, 255, 255, 0.95));
}

.vsc-selected {
  border-color: rgb(var(--v-brand, 22 119 255) / 0.65);
  box-shadow:
    0 10px 24px -6px rgb(var(--v-brand, 22 119 255) / 0.28),
    0 0 0 2px rgb(var(--v-brand, 22 119 255) / 0.16);
}

.vsc-card:active {
  transform: scale(0.975);
}

.vsc-card:focus-visible {
  outline: 2px solid rgb(var(--v-brand, 22 119 255));
  outline-offset: 2px;
}

/* 保留原版颇具辨识度的顶部大幅探出大号编号水印（卡片 overflow: visible） */
.vsc-no {
  position: absolute;
  right: 16px;
  top: -20px;
  font-size: 52px;
  line-height: 1;
  font-weight: 900;
  letter-spacing: -0.03em;
  font-variant-numeric: tabular-nums;
  color: rgb(var(--v-text-primary, 31 31 31) / 0.06);
  pointer-events: none;
  user-select: none;
  transition: color 0.22s ease;
}

.vsc-card:hover .vsc-no,
.vsc-selected .vsc-no {
  color: rgb(var(--v-brand, 22 119 255) / 0.13);
}

.vsc-body {
  position: relative;
  z-index: 2;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.vsc-row-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.vsc-title {
  margin: 0;
  min-width: 0;
  flex: 1;
  font-size: 16px;
  line-height: 24px;
  font-weight: 700;
  color: rgb(var(--v-text-primary, 31 31 31));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.vsc-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.vsc-lang {
  font-size: 13px;
  line-height: 20px;
  font-weight: 700;
  letter-spacing: 0.02em;
  color: rgb(var(--v-brand-strong, 9 88 217));
}

.vsc-lang-placeholder {
  font-size: 12px;
  font-weight: 500;
  color: rgb(var(--v-text-tertiary, 140 148 162));
}

.vsc-paid {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 20px;
  padding: 0 7px;
  border-radius: 9999px;
  font-size: 11px;
  font-weight: 700;
  color: var(--v-paid-fg, #e11d48);
  background-color: var(--v-paid-bg, rgba(244, 63, 94, 0.1));
  border: 1px solid var(--v-paid-border, rgba(244, 63, 94, 0.24));
  max-width: 88px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.vsc-paid-dot {
  width: 4px;
  height: 4px;
  border-radius: 9999px;
  background-color: currentColor;
  flex-shrink: 0;
}

.vsc-video {
  position: relative;
  z-index: 6;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border-radius: 9999px;
  text-decoration: none;
  color: var(--v-bili-fg, #ec4899);
  background-color: var(--v-bili-bg, rgba(251, 114, 153, 0.13));
  border: 1px solid var(--v-bili-border, rgba(251, 114, 153, 0.24));
  transition:
    transform 0.15s ease,
    opacity 0.15s ease;
}

.vsc-video:hover {
  transform: scale(1.04);
  opacity: 0.9;
}

.vsc-ico {
  width: 12px;
  height: 12px;
  display: block;
}

.vsc-remark-btn {
  position: relative;
  z-index: 6;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 9999px;
  background-color: rgb(var(--v-text-primary, 26 32 44) / 0.06);
  color: rgb(var(--v-text-secondary, 90 100 118));
  cursor: pointer;
  transition:
    background-color 0.14s ease,
    color 0.14s ease;
}

.vsc-remark-btn:hover {
  background-color: rgb(var(--v-brand, 22 119 255) / 0.14);
  color: rgb(var(--v-brand-strong, 9 88 217));
}

.vsc-row-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
  overflow: hidden;
}

.vsc-singer {
  margin: 0;
  min-width: 0;
  flex: 1;
  font-size: 13px;
  line-height: 20px;
  color: rgb(var(--v-text-secondary, 90 100 118));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.vsc-tags-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.vsc-tags {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 6px;
  height: 20px;
  overflow: hidden;
}

/* 使用 font-weight: 500 避免 Windows 微软雅黑在 600 字重下触发小字号强行伪加粗 */
.vsc-tag {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 8px;
  border-radius: 9999px;
  font-size: 12px;
  line-height: 20px;
  font-weight: 500;
  white-space: nowrap;
  flex-shrink: 0;
}

.vsc-tag-more {
  background-color: rgb(var(--v-text-primary, 26 32 44) / 0.07);
  color: rgb(var(--v-text-secondary, 90 100 118));
  font-variant-numeric: tabular-nums;
}

.vsc-inline-remark {
  margin-top: 2px;
  padding-top: 8px;
  border-top: 1px dashed rgb(var(--v-border, 220 227 238) / 0.8);
  font-size: 12px;
  line-height: 18px;
  color: rgb(var(--v-text-secondary, 90 100 118));
  word-break: break-word;
}

/* 轻薄微模糊点歌提示层：仅 1.5px 柔雾 + 淡品牌染底，确保悬停时底层歌名与歌手依然清晰可读 */
.vsc-hover-overlay {
  position: absolute;
  inset: 0;
  z-index: 4;
  border-radius: 15px;
  display: flex;
  align-items: center;
  justify-content: center;
  background-color: rgb(var(--v-brand, 22 119 255) / 0.12);
  backdrop-filter: blur(1.5px);
  -webkit-backdrop-filter: blur(1.5px);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.18s cubic-bezier(0.215, 0.61, 0.355, 1);
}

.vsc-hover-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 13px;
  border-radius: 9999px;
  font-size: 13px;
  font-weight: 700;
  line-height: 18px;
  color: rgb(var(--v-brand-strong, 9 88 217));
  background-color: rgb(var(--v-bg-card, 255 255 255) / 0.92);
  border: 1px solid rgb(var(--v-brand, 22 119 255) / 0.28);
  box-shadow: 0 4px 14px rgb(var(--v-brand, 22 119 255) / 0.2);
  transform: translateY(3px) scale(0.97);
  transition:
    transform 0.18s cubic-bezier(0.215, 0.61, 0.355, 1),
    background-color 0.18s ease,
    color 0.18s ease,
    border-color 0.18s ease;
}

.vsc-pill-ico {
  width: 13px;
  height: 13px;
  display: block;
}

.vsc-card:hover .vsc-hover-overlay,
.vsc-copied .vsc-hover-overlay {
  opacity: 1;
}

.vsc-card:hover .vsc-hover-chip,
.vsc-copied .vsc-hover-chip {
  transform: translateY(0) scale(1);
}

.vsc-copied .vsc-hover-chip {
  color: #ffffff;
  border-color: #10b981;
  background-color: #10b981;
  box-shadow: 0 6px 18px rgba(16, 185, 129, 0.38);
}

.vsc-pulse-ring {
  position: absolute;
  inset: -2px;
  border-radius: 18px;
  border: 2px solid rgb(var(--v-brand, 22 119 255));
  pointer-events: none;
  animation: vsc-pulse 1.25s cubic-bezier(0.215, 0.61, 0.355, 1) infinite;
}

@keyframes vsc-pulse {
  0% {
    opacity: 0.92;
    transform: scale(1);
  }
  75%,
  100% {
    opacity: 0;
    transform: scale(1.025);
  }
}

/* 悬浮备注卡片：无缝贴合卡片底边，鼠标移入不中断 hover */
.vsc-remark-pop {
  position: absolute;
  top: calc(100% - 2px);
  left: 6px;
  right: 6px;
  z-index: 35;
  padding: 10px 14px;
  font-size: 12px;
  line-height: 19px;
  color: rgb(var(--v-text-secondary, 90 100 118));
  background-color: rgb(var(--v-bg-card, 255 255 255) / 0.96);
  backdrop-filter: blur(18px) saturate(160%);
  -webkit-backdrop-filter: blur(18px) saturate(160%);
  border: 1px solid rgb(var(--v-brand, 22 119 255) / 0.24);
  border-top: 0;
  border-radius: 0 0 14px 14px;
  box-shadow:
    0 14px 32px -6px rgba(15, 23, 42, 0.16),
    0 4px 12px rgb(var(--v-brand, 22 119 255) / 0.12);
  opacity: 0;
  visibility: hidden;
  transform: translateY(-4px);
  pointer-events: none;
  word-break: break-word;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  transition:
    opacity 0.16s ease,
    transform 0.16s ease,
    visibility 0.16s;
}

.vsc-remark-label {
  flex-shrink: 0;
  padding: 1px 7px;
  border-radius: 9999px;
  font-size: 10px;
  font-weight: 700;
  color: rgb(var(--v-brand-strong, 9 88 217));
  background-color: rgb(var(--v-brand, 22 119 255) / 0.12);
}

.vsc-remark-open {
  z-index: 30;
}

.vsc-remark-open .vsc-remark-pop {
  opacity: 1;
  visibility: visible;
  transform: none;
  pointer-events: auto;
}

@media (hover: hover) {
  .vsc-card:hover {
    z-index: 30;
  }
  .vsc-card:hover .vsc-remark-pop {
    opacity: 1;
    visibility: visible;
    transform: none;
    pointer-events: auto;
  }
  .vsc-remark-btn {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .vsc-card,
  .vsc-hover-overlay,
  .vsc-hover-chip,
  .vsc-pulse-ring {
    transition: none;
    animation: none;
  }
  .vsc-card:hover {
    transform: none;
  }
}
</style>
