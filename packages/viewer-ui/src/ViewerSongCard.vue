<script setup lang="ts">
import { computed, ref } from 'vue'
import { songTags, type ViewerSong } from './types'

const props = withDefaults(
  defineProps<{
    song: ViewerSong
    /** 当前列表展示序号（从 1 起） */
    no: number
    /** 暗黑模式（用于曲风标签适配亮/暗双套配色） */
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
  }>(),
  {
    dark: false,
    cardWidth: 0,
    highlighted: false,
    selected: false,
    copied: false,
    inlineRemark: false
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

/** 亮/暗双套 Ant Design 风格柔和标签色板 */
const LIGHT_TAG_PALETTE = [
  { bg: '#E6F4FF', fg: '#0958D9', bd: '#BAE0FF' },
  { bg: '#F9F0FF', fg: '#531DAB', bd: '#EFDBFF' },
  { bg: '#E6FFFB', fg: '#08979C', bd: '#B5F5EC' },
  { bg: '#F6FFED', fg: '#389E0D', bd: '#D9F7BE' },
  { bg: '#FFF0F6', fg: '#C41D7F', bd: '#FFADD2' },
  { bg: '#FFF7E6', fg: '#D46B08', bd: '#FFD591' },
  { bg: '#F0F5FF', fg: '#1D39C4', bd: '#D6E4FF' },
  { bg: '#FCFFE6', fg: '#5B8C00', bd: '#EAFF8F' }
] as const

const DARK_TAG_PALETTE = [
  { bg: 'rgba(22, 119, 255, 0.16)', fg: '#69B1FF', bd: 'rgba(22, 119, 255, 0.34)' },
  { bg: 'rgba(114, 46, 209, 0.18)', fg: '#B37FEB', bd: 'rgba(114, 46, 209, 0.36)' },
  { bg: 'rgba(19, 194, 194, 0.16)', fg: '#5CDBD3', bd: 'rgba(19, 194, 194, 0.34)' },
  { bg: 'rgba(82, 196, 26, 0.16)', fg: '#95DE64', bd: 'rgba(82, 196, 26, 0.34)' },
  { bg: 'rgba(235, 47, 150, 0.16)', fg: '#FF85C0', bd: 'rgba(235, 47, 150, 0.34)' },
  { bg: 'rgba(250, 140, 22, 0.16)', fg: '#FFC069', bd: 'rgba(250, 140, 22, 0.34)' },
  { bg: 'rgba(47, 84, 235, 0.18)', fg: '#85A5FF', bd: 'rgba(47, 84, 235, 0.36)' },
  { bg: 'rgba(160, 217, 17, 0.16)', fg: '#D3F261', bd: 'rgba(160, 217, 17, 0.34)' }
] as const

function tagStyle(key: string) {
  let hash = 0
  for (const ch of key) hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0
  const palette = props.dark ? DARK_TAG_PALETTE : LIGHT_TAG_PALETTE
  const c = palette[hash % palette.length]!
  return {
    backgroundColor: c.bg,
    color: c.fg,
    borderColor: c.bd
  }
}

const allTags = computed(() => {
  const tags = songTags(props.song)
  const counts = props.tagCounts
  if (!counts) return tags
  return tags
    .map((tag, i) => ({ tag, i, count: counts.get(tag) ?? 0 }))
    .sort((a, b) => b.count - a.count || a.i - b.i)
    .map(x => x.tag)
})

const MAX_TAGS = 8
const CARD_INSET = 34
const ROW_GAP = 8
const TAG_GAP = 5
const TAG_PAD = 14
const MORE_W = 32

function estimateTagWidth(tag: string): number {
  let w = 0
  for (const ch of tag) w += (ch.codePointAt(0) ?? 0) > 0xff ? 11.5 : 7
  return Math.ceil(w + TAG_PAD + 2)
}

const tagLayout = computed(() => {
  const all = allTags.value
  const w = props.cardWidth
  if (!w) {
    return {
      tags: all.slice(0, 3),
      rest: Math.max(0, all.length - 3),
      maxWidth: 160
    }
  }
  const inner = Math.max(0, w - CARD_INSET)
  // 至少为左侧歌手名保留 36% 空间，避免标签挤光歌手展示
  const maxTagZone = Math.max(76, Math.floor(inner * 0.62))
  const fit = (budget: number) => {
    let used = 0
    let n = 0
    for (const tag of all.slice(0, MAX_TAGS)) {
      const tw = estimateTagWidth(tag) + (n ? TAG_GAP : 0)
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
      'vsc-paid-accent': hasPaid,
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
    <!-- 左侧克制状态色条（hover/选中/付费时亮起，无悬浮位移） -->
    <span class="vsc-accent-bar" aria-hidden="true" />

    <!-- 右下角序号水印（tabular-nums，不遮挡歌名与右上角信息） -->
    <span class="vsc-no" aria-hidden="true">{{ String(no).padStart(2, '0') }}</span>

    <div class="vsc-body">
      <!-- 第一行：歌名 + 语种 / 付费 / 歌切 / 备注角标 -->
      <div class="vsc-row-top">
        <h3 class="vsc-title" :title="song.title">{{ song.title }}</h3>
        <div class="vsc-meta">
          <span v-if="song.lang" class="vsc-lang">{{ song.lang }}</span>
          <span v-if="paidLabel" class="vsc-paid" :title="`付费点歌：${paidLabel}`">{{ paidLabel }}</span>
          <a
            v-if="videoUrl"
            :href="videoUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="vsc-video"
            title="观看 B 站歌曲切片"
            @click.stop
          >
            <svg viewBox="0 0 24 24" class="vsc-ico" fill="currentColor" aria-hidden="true">
              <path d="M8 5.5v13l11-6.5-11-6.5z" />
            </svg>
            <span>歌切</span>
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

      <!-- 第二行：歌手 + 预算裁切曲风标签 + 轻提示 -->
      <div class="vsc-row-bottom">
        <p class="vsc-singer" :title="song.singer">{{ song.singer || '—' }}</p>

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
          <span v-if="tagLayout.rest > 0" class="vsc-tag vsc-tag-more" :title="`全部曲风：${allTags.join('、')}`">
            +{{ tagLayout.rest }}
          </span>
        </div>
      </div>

      <!-- 内嵌备注（仅歌曲编辑 Modal 实时预览模式使用） -->
      <div v-if="inlineRemark && remark" class="vsc-inline-remark">备注：{{ remark }}</div>
    </div>

    <!-- 轻克制右下/右上状态角标：hover 显示「点歌」，复制后短闪「已复制」；不遮挡歌名 -->
    <span class="vsc-copy-cue" aria-hidden="true">{{ copied ? '已复制' : '点歌' }}</span>

    <!-- 随机点歌高亮描边 -->
    <span v-if="highlighted" class="vsc-pulse-ring" aria-hidden="true" />

    <!-- 悬浮备注面板（绝对定位，不占虚拟滚动行高） -->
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
  height: 96px;
  box-sizing: border-box;
  padding: 14px 16px 13px 18px;
  border-radius: 10px;
  background-color: rgb(var(--v-bg-card, 255 255 255));
  border: 1px solid rgb(var(--v-border, 226 230 236));
  text-align: left;
  cursor: pointer;
  user-select: none;
  display: flex;
  flex-direction: column;
  justify-content: center;
  transition:
    border-color 0.14s ease,
    background-color 0.14s ease;
}

.vsc-auto-height {
  height: auto;
  min-height: 96px;
}

.vsc-card:hover,
.vsc-selected {
  border-color: rgb(var(--v-brand, 22 119 255));
}

.vsc-card:focus-visible {
  outline: 2px solid rgb(var(--v-brand, 22 119 255));
  outline-offset: 2px;
}

.vsc-accent-bar {
  position: absolute;
  left: 0;
  top: 10px;
  bottom: 10px;
  width: 3px;
  border-radius: 0 3px 3px 0;
  background-color: transparent;
  transition: background-color 0.14s ease;
}

.vsc-paid-accent .vsc-accent-bar {
  background-color: var(--v-paid-border, #fde68a);
}

.vsc-card:hover .vsc-accent-bar,
.vsc-selected .vsc-accent-bar,
.vsc-highlighted .vsc-accent-bar {
  background-color: rgb(var(--v-brand, 22 119 255));
}

.vsc-no {
  position: absolute;
  right: 12px;
  bottom: 4px;
  font-size: 30px;
  line-height: 1;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: rgb(var(--v-text-primary, 29 33 41) / 0.055);
  pointer-events: none;
  user-select: none;
}

.vsc-body {
  position: relative;
  z-index: 2;
  display: flex;
  flex-direction: column;
  gap: 10px;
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
  font-size: 15px;
  line-height: 22px;
  font-weight: 600;
  color: rgb(var(--v-text-primary, 29 33 41));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.vsc-meta {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.vsc-lang {
  font-size: 12px;
  line-height: 18px;
  font-weight: 600;
  color: rgb(var(--v-brand-strong, 9 88 217));
  white-space: nowrap;
}

.vsc-paid {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 6px;
  border-radius: 4px;
  font-size: 11px;
  line-height: 1;
  font-weight: 600;
  white-space: nowrap;
  color: var(--v-paid-fg, #b45309);
  background-color: var(--v-paid-bg, #fffbeb);
  border: 1px solid var(--v-paid-border, #fde68a);
}

.vsc-video {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 20px;
  padding: 0 6px;
  border-radius: 4px;
  font-size: 11px;
  line-height: 1;
  font-weight: 600;
  text-decoration: none;
  white-space: nowrap;
  color: var(--v-bili-fg, #e84e7a);
  background-color: var(--v-bili-bg, #fff0f4);
  border: 1px solid var(--v-bili-border, #ffccd9);
  transition: opacity 0.12s ease;
}

.vsc-video:hover {
  opacity: 0.85;
}

.vsc-ico {
  width: 11px;
  height: 11px;
  display: block;
  flex-shrink: 0;
}

.vsc-remark-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 1px solid rgb(var(--v-border, 226 230 236));
  border-radius: 4px;
  background-color: rgb(var(--v-bg-subtle, 244 246 249));
  color: rgb(var(--v-text-secondary, 92 100 112));
  cursor: pointer;
}

.vsc-row-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.vsc-singer {
  margin: 0;
  min-width: 0;
  flex: 1;
  font-size: 13px;
  line-height: 20px;
  color: rgb(var(--v-text-secondary, 92 100 112));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.vsc-tags-wrap {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
  min-width: 0;
}

.vsc-tags {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 5px;
  height: 20px;
  overflow: hidden;
}

.vsc-tag {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 7px;
  border-radius: 4px;
  border: 1px solid transparent;
  font-size: 11px;
  line-height: 1;
  font-weight: 500;
  white-space: nowrap;
  flex-shrink: 0;
}

.vsc-tag-more {
  background-color: rgb(var(--v-bg-subtle, 244 246 249));
  border-color: rgb(var(--v-border, 226 230 236));
  color: rgb(var(--v-text-secondary, 92 100 112));
}

.vsc-inline-remark {
  padding-top: 6px;
  border-top: 1px solid rgb(var(--v-border, 226 230 236));
  font-size: 11px;
  line-height: 16px;
  color: rgb(var(--v-text-tertiary, 138 146 160));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.vsc-copy-cue {
  position: absolute;
  top: -1px;
  right: 12px;
  z-index: 4;
  padding: 1px 7px;
  border-radius: 0 0 4px 4px;
  font-size: 10px;
  line-height: 15px;
  font-weight: 600;
  color: rgb(var(--v-on-brand, 255 255 255));
  background-color: rgb(var(--v-on-brand-bg, 9 88 217));
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.14s ease;
}

.vsc-card:hover .vsc-copy-cue,
.vsc-copied .vsc-copy-cue {
  opacity: 1;
}

.vsc-copied .vsc-copy-cue {
  background-color: #16a34a;
}

.vsc-pulse-ring {
  position: absolute;
  inset: -1px;
  border-radius: 10px;
  border: 2px solid rgb(var(--v-brand, 22 119 255));
  pointer-events: none;
  animation: vsc-pulse 1.2s ease-out infinite;
}

@keyframes vsc-pulse {
  0% {
    opacity: 0.9;
  }
  70%,
  100% {
    opacity: 0;
  }
}

.vsc-remark-pop {
  position: absolute;
  top: calc(100% - 1px);
  left: -1px;
  right: -1px;
  z-index: 25;
  padding: 9px 14px 10px;
  border-radius: 0 0 10px 10px;
  border: 1px solid rgb(var(--v-brand, 22 119 255));
  border-top: 1px dashed rgb(var(--v-border, 226 230 236));
  background-color: rgb(var(--v-bg-card, 255 255 255));
  box-shadow: 0 8px 18px rgba(0, 0, 0, 0.12);
  font-size: 12px;
  line-height: 18px;
  color: rgb(var(--v-text-secondary, 92 100 112));
  display: flex;
  align-items: baseline;
  gap: 6px;
  word-break: break-word;
  opacity: 0;
  visibility: hidden;
  transform: translateY(-4px);
  pointer-events: none;
  transition:
    opacity 0.14s ease,
    transform 0.14s ease,
    visibility 0.14s;
}

.vsc-remark-label {
  flex-shrink: 0;
  font-size: 11px;
  font-weight: 600;
  color: rgb(var(--v-brand-strong, 9 88 217));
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
    opacity: 0.72;
  }
}
</style>
