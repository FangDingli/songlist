<script setup lang="ts">
import { CheckOutlined, CopyOutlined, ReloadOutlined, UndoOutlined } from '@antdv-next/icons'
import {
  filterOverlaySongs,
  isBlankOrUnknown,
  resolveDisplayField,
  songLangs,
  songTags,
  type OverlayPaidFilter
} from '@songlist/shared'
import type { ViewerSong } from '@songlist/viewer-ui'
import { App, type SegmentedProps } from 'antdv-next'
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'

type PlainTextLayout = 'lines' | 'inline'

const props = withDefaults(
  defineProps<{
    songs: ViewerSong[]
    usingSampleSongs?: boolean
    emptyFieldText?: string | null
  }>(),
  {
    usingSampleSongs: false,
    emptyFieldText: ''
  }
)

const DEFAULT_PLAIN_CONFIG = {
  layout: 'lines' as PlainTextLayout,
  songsPerLine: 1,
  separator: '   ·   ',
  loopPad: true,
  showPaid: true,
  showSinger: false,
  showIndex: false,
  showLang: false,
  showGenre: false,
  shuffle: false,
  paidFilter: 'all' as OverlayPaidFilter,
  lang: '',
  genre: ''
}

const PER_LINE_PRESETS = [1, 2, 3, 5, 10] as const

const SEPARATOR_PRESETS = [
  { label: '中点 ·', value: '   ·   ' },
  { label: '竖线 |', value: '   |   ' },
  { label: '斜杠 /', value: '   /   ' },
  { label: '宽空格', value: '      ' }
] as const

const layoutOptions: SegmentedProps['options'] = [
  { value: 'lines', label: '按行排布（自定义每行首数）' },
  { value: 'inline', label: '全部单行（横向滚动）' }
]

const paidFilterOptions: SegmentedProps['options'] = [
  { value: 'all', label: '全部歌曲' },
  { value: 'free', label: '仅免费歌' },
  { value: 'paid', label: '仅付费 / SC' }
]

const { message } = App.useApp()

/** 独立于浏览器源预览的状态，调整此面板任何项均不会影响 OBS 浏览器源配置 */
const state = reactive({ ...DEFAULT_PLAIN_CONFIG })
const shuffleSeed = ref(1)
const copied = ref(false)
let copyTimer: ReturnType<typeof setTimeout> | null = null

const availableLangs = computed(() => {
  const counts = new Map<string, number>()
  for (const s of props.songs) {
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
  for (const s of props.songs) {
    for (const g of songTags(s)) {
      if (!isBlankOrUnknown(g)) counts.set(g, (counts.get(g) ?? 0) + 1)
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => ({ value: name, label: `${name} (${count})` }))
})

const filteredSongs = computed(() =>
  filterOverlaySongs(props.songs, {
    paidFilter: state.paidFilter,
    lang: state.lang,
    genre: state.genre
  })
)

const orderedSongs = ref<ViewerSong[]>([])

function rebuildOrderedSongs() {
  const list = [...filteredSongs.value]
  if (state.shuffle && list.length > 1) {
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
  [filteredSongs, () => state.shuffle, shuffleSeed],
  () => {
    rebuildOrderedSongs()
  },
  { immediate: true }
)

function formatPaidLabel(song: ViewerSong): string {
  const paid = song.paid?.trim()
  if (paid) return paid
  const sc = song.sc !== undefined && song.sc !== null ? String(song.sc).trim() : ''
  return sc && sc !== '0' ? `${sc}SC` : ''
}

const showSeparatorConfig = computed(() => state.layout === 'inline' || state.songsPerLine > 1)

const formattedEntries = computed(() => {
  const fallback = props.emptyFieldText?.trim() ?? ''
  return orderedSongs.value.map((song, idx) => {
    const parts: string[] = []
    const prefix = state.showIndex ? `${String(idx + 1).padStart(2, '0')}. ` : ''
    parts.push(`${prefix}${song.title}`)

    if (state.showSinger) {
      const singer = resolveDisplayField(song.singer, fallback)
      if (singer) parts.push(`- ${singer}`)
    }

    if (state.showPaid) {
      const paid = formatPaidLabel(song)
      if (paid) parts.push(`[${paid}]`)
    }

    const tags: string[] = []
    if (state.showLang) {
      tags.push(...songLangs(song).filter(l => !isBlankOrUnknown(l)))
    }
    if (state.showGenre) {
      tags.push(...songTags(song).filter(g => !isBlankOrUnknown(g)))
    }
    if (tags.length > 0) {
      parts.push(`(${tags.join(' / ')})`)
    }

    return parts.join(' ')
  })
})

const outputLines = computed<string[]>(() => {
  const entries = formattedEntries.value
  if (entries.length === 0) return []
  const sep = state.separator || '   '

  if (state.layout === 'inline') {
    return [state.loopPad ? `${entries.join(sep)}${sep}` : entries.join(sep)]
  }

  const perLine = Math.max(1, Math.min(50, Math.round(state.songsPerLine || 1)))
  const lines: string[] = []
  for (let i = 0; i < entries.length; i += perLine) {
    lines.push(entries.slice(i, i + perLine).join(sep))
  }
  return lines
})

const plainTextOutput = computed(() => {
  if (outputLines.value.length === 0) return ''
  if (state.layout === 'inline') return outputLines.value[0] ?? ''
  return state.loopPad ? `${outputLines.value.join('\n')}\n` : outputLines.value.join('\n')
})

function handleLayoutChange(v: string | number) {
  if (v === 'lines' || v === 'inline') {
    state.layout = v
  }
}

function handlePaidFilterChange(v: string | number) {
  if (v === 'all' || v === 'free' || v === 'paid') {
    state.paidFilter = v
  }
}

function handleSongsPerLineChange(v: number | string | null) {
  const num = Number(v)
  if (!Number.isFinite(num)) return
  state.songsPerLine = Math.max(1, Math.min(50, Math.round(num)))
}

function resetConfig() {
  Object.assign(state, DEFAULT_PLAIN_CONFIG)
  message.success('已恢复纯文本导出默认配置')
}

async function copyAll() {
  if (!plainTextOutput.value) {
    message.warning('当前筛选条件下没有可复制的歌曲')
    return
  }
  try {
    await navigator.clipboard.writeText(plainTextOutput.value)
    copied.value = true
    message.success(`已复制 ${orderedSongs.value.length} 首歌曲文本，可直接粘贴到 OBS 文本来源`)
    if (copyTimer) clearTimeout(copyTimer)
    copyTimer = setTimeout(() => {
      copied.value = false
    }, 2000)
  } catch {
    message.error('复制失败，请手动选中右侧文本框复制')
  }
}

onBeforeUnmount(() => {
  if (copyTimer) {
    clearTimeout(copyTimer)
    copyTimer = null
  }
})
</script>

<template>
  <div class="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
    <!-- 左侧：独立导出规则（不联动浏览器源预览） -->
    <div class="xl:col-span-5 space-y-4 min-w-0">
      <!-- 1. 排布与每行首数 -->
      <section class="console-panel p-4 space-y-3.5">
        <div class="flex items-center justify-between gap-2">
          <div class="text-sm font-600 a-color-text">排布与分行规则</div>
          <AButton size="small" @click="resetConfig">
            <template #icon><UndoOutlined /></template>
            恢复默认
          </AButton>
        </div>

        <div class="space-y-1.5">
          <div class="text-xs font-600 a-color-text-secondary">输出排布</div>
          <ASegmented :value="state.layout" :options="layoutOptions" block @change="handleLayoutChange" />
        </div>

        <div v-if="state.layout === 'lines'" class="space-y-2">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-600 a-color-text-secondary">每行歌曲数量</span>
            <AInputNumber
              :value="state.songsPerLine"
              :min="1"
              :max="50"
              size="small"
              class="w-24!"
              @change="handleSongsPerLineChange"
            />
          </div>
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="text-[11px] a-color-text-tertiary">快捷选择：</span>
            <AButton
              v-for="n in PER_LINE_PRESETS"
              :key="n"
              size="small"
              :autoInsertSpace="false"
              :color="state.songsPerLine === n ? 'primary' : 'default'"
              :variant="state.songsPerLine === n ? 'solid' : 'outlined'"
              @click="state.songsPerLine = n"
            >
              每行 {{ n }} 首
            </AButton>
          </div>
        </div>

        <div v-if="showSeparatorConfig" class="space-y-2">
          <div class="text-xs font-600 a-color-text-secondary">
            {{ state.layout === 'inline' ? '歌曲分隔符' : '同行歌曲分隔符' }}
          </div>
          <div class="flex flex-wrap items-center gap-1.5">
            <AInput v-model:value="state.separator" placeholder="例如：   ·   " class="w-32! font-mono! text-xs!" />
            <AButton
              v-for="sep in SEPARATOR_PRESETS"
              :key="sep.label"
              size="small"
              :autoInsertSpace="false"
              @click="state.separator = sep.value"
            >
              {{ sep.label }}
            </AButton>
          </div>
        </div>

        <label
          class="flex items-center justify-between gap-2 px-3 py-2 rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary cursor-pointer"
        >
          <span class="text-xs a-color-text">
            {{
              state.layout === 'inline'
                ? '末尾补分隔符（OBS 横向循环防首尾粘连）'
                : '末尾补空行（OBS 纵向循环防首尾粘连）'
            }}
          </span>
          <ASwitch size="small" :checked="state.loopPad" @change="v => (state.loopPad = Boolean(v))" />
        </label>
      </section>

      <!-- 2. 输出字段与顺序 -->
      <section class="console-panel p-4 space-y-3">
        <div class="text-sm font-600 a-color-text">包含字段（默认仅歌名与付费）</div>
        <div class="grid grid-cols-2 gap-2">
          <label
            class="flex items-center justify-between gap-2 px-3 py-2 rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary cursor-pointer"
          >
            <span class="text-xs a-color-text">付费 / SC</span>
            <ASwitch size="small" :checked="state.showPaid" @change="v => (state.showPaid = Boolean(v))" />
          </label>
          <label
            class="flex items-center justify-between gap-2 px-3 py-2 rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary cursor-pointer"
          >
            <span class="text-xs a-color-text">歌手名称</span>
            <ASwitch size="small" :checked="state.showSinger" @change="v => (state.showSinger = Boolean(v))" />
          </label>
          <label
            class="flex items-center justify-between gap-2 px-3 py-2 rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary cursor-pointer"
          >
            <span class="text-xs a-color-text">歌曲编号</span>
            <ASwitch size="small" :checked="state.showIndex" @change="v => (state.showIndex = Boolean(v))" />
          </label>
          <label
            class="flex items-center justify-between gap-2 px-3 py-2 rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary cursor-pointer"
          >
            <span class="text-xs a-color-text">语种标签</span>
            <ASwitch size="small" :checked="state.showLang" @change="v => (state.showLang = Boolean(v))" />
          </label>
          <label
            class="flex items-center justify-between gap-2 px-3 py-2 rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary cursor-pointer"
          >
            <span class="text-xs a-color-text">曲风标签</span>
            <ASwitch size="small" :checked="state.showGenre" @change="v => (state.showGenre = Boolean(v))" />
          </label>
          <label
            class="flex items-center justify-between gap-2 px-3 py-2 rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary cursor-pointer"
          >
            <span class="text-xs a-color-text">随机打乱顺序</span>
            <ASwitch size="small" :checked="state.shuffle" @change="v => (state.shuffle = Boolean(v))" />
          </label>
        </div>
      </section>

      <!-- 3. 曲目筛选 -->
      <section class="console-panel p-4 space-y-3">
        <div class="text-sm font-600 a-color-text">曲目筛选</div>

        <div class="space-y-1.5">
          <div class="text-xs font-600 a-color-text-secondary">按付费状态</div>
          <ASegmented :value="state.paidFilter" :options="paidFilterOptions" block @change="handlePaidFilterChange" />
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div class="space-y-1.5">
            <div class="text-xs font-600 a-color-text-secondary">指定语种</div>
            <ASelect
              :value="state.lang || undefined"
              :options="availableLangs"
              placeholder="全部语种"
              allowClear
              showSearch
              class="w-full"
              @change="v => (state.lang = typeof v === 'string' ? v : '')"
            />
          </div>
          <div class="space-y-1.5">
            <div class="text-xs font-600 a-color-text-secondary">指定曲风</div>
            <ASelect
              :value="state.genre || undefined"
              :options="availableGenres"
              placeholder="全部曲风"
              allowClear
              showSearch
              class="w-full"
              @change="v => (state.genre = typeof v === 'string' ? v : '')"
            />
          </div>
        </div>
      </section>
    </div>

    <!-- 右侧：纯文本只读输出与复制 -->
    <section class="xl:col-span-7 console-panel p-4 space-y-3 min-w-0">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-2 min-w-0">
          <span class="text-sm font-600 a-color-text">歌单纯文本输出（只读）</span>
          <ATag :color="orderedSongs.length > 0 ? 'processing' : 'warning'" class="m-0! tabular-nums">
            {{ orderedSongs.length }} 首 · {{ outputLines.length }} 行
          </ATag>
          <ATag v-if="usingSampleSongs" color="default" class="m-0!">示例歌单</ATag>
        </div>

        <div class="flex items-center gap-2 shrink-0">
          <ATooltip v-if="state.shuffle" title="重新随机排序">
            <AButton size="small" @click="shuffleSeed += 1">
              <template #icon><ReloadOutlined /></template>
            </AButton>
          </ATooltip>
          <AButton type="primary" size="small" :disabled="!plainTextOutput" @click="copyAll">
            <template #icon>
              <CheckOutlined v-if="copied" />
              <CopyOutlined v-else />
            </template>
            {{ copied ? '已复制文本' : '复制全部文本' }}
          </AButton>
        </div>
      </div>

      <ATextarea
        :value="plainTextOutput"
        readonly
        :rows="20"
        placeholder="当前筛选条件下暂无歌曲"
        class="font-mono! text-xs! leading-relaxed!"
      />

      <div class="flex flex-wrap items-center justify-between gap-2 text-[11px] a-color-text-tertiary">
        <span>
          OBS 用法：来源 → 添加「文本（GDI+）」粘贴上方内容 → 右键该来源 → 滤镜 → 添加「滚动」滤镜，即可在 OBS
          内自由调整字体、描边与速度。
        </span>
        <span class="font-mono tabular-nums shrink-0">{{ plainTextOutput.length }} 字符</span>
      </div>
    </section>
  </div>
</template>
