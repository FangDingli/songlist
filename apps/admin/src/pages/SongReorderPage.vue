<script setup lang="ts">
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  CrownOutlined,
  DownOutlined,
  DownloadOutlined,
  HolderOutlined,
  ReloadOutlined,
  SaveOutlined,
  SearchOutlined,
  SortAscendingOutlined,
  SwapOutlined,
  UndoOutlined,
  UploadOutlined,
  VerticalAlignBottomOutlined,
  VerticalAlignTopOutlined
} from '@antdv-next/icons'
import { isPaidSong, songLangs, songTags } from '@songlist/shared'
import { App, type MenuProps } from 'antdv-next'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRoute } from 'vue-router'
import { ApiError, downloadAuthenticatedFile, eden, unwrap } from '../api/client'
import EmptyState from '../components/EmptyState.vue'
import SimpleImportModal from '../components/SimpleImportModal.vue'
import type { SongItem } from '../components/SongEditorModal.vue'
import { loadStreamerDetail, syncStreamerRef } from '../stores/auth'
import { formatNumber } from '../utils/format'

const ROW_H = 48
const OVERSCAN = 8

const { message } = App.useApp()
const route = useRoute()
const streamerId = computed(() => String(route.params.id ?? '').toLowerCase())

const loading = ref(false)
const saving = ref(false)
const exporting = ref(false)
const importOpen = ref(false)

/** 后端已保存的顺序（用于对比偏移与重置） */
const savedOrder = ref<SongItem[]>([])
/** 当前编辑中的全量歌曲顺序 */
const draftList = ref<SongItem[]>([])

/** 快速定位搜索（高亮匹配项并支持跳转到上一条/下一条，不隐藏列表行以保证顺序完整） */
const locateKeyword = ref('')
const locateCursor = ref(0)

/** 拖拽状态 */
const draggingIdx = ref<number | null>(null)
const dragOverIdx = ref<number | null>(null)

/** 指定位置跳转气泡状态 */
const jumpPopoverId = ref<number | null>(null)
const jumpTargetRank = ref<number | null>(null)

/** 虚拟列表视口测算 */
const viewportRef = ref<HTMLElement | null>(null)
const viewportHeight = ref(420)
const scrollTop = ref(0)
let resizeObserver: ResizeObserver | null = null

const savedRankMap = computed(() => {
  const map = new Map<number, number>()
  savedOrder.value.forEach((s, idx) => map.set(s.id, idx))
  return map
})

const isOrderDirty = computed(() => {
  if (draftList.value.length !== savedOrder.value.length) return true
  for (let i = 0; i < draftList.value.length; i++) {
    if (draftList.value[i]!.id !== savedOrder.value[i]!.id) return true
  }
  return false
})

const matchedIndices = computed(() => {
  const kw = locateKeyword.value.trim().toLowerCase()
  if (!kw) return [] as number[]
  const indices: number[] = []
  draftList.value.forEach((s, i) => {
    if (
      s.title.toLowerCase().includes(kw) ||
      s.singer.toLowerCase().includes(kw) ||
      s.lang.toLowerCase().includes(kw) ||
      s.genre.toLowerCase().includes(kw)
    ) {
      indices.push(i)
    }
  })
  return indices
})

const matchedIndexSet = computed(() => new Set(matchedIndices.value))
const activeMatchIdx = computed(() => {
  if (matchedIndices.value.length === 0) return -1
  const safeCursor =
    ((locateCursor.value % matchedIndices.value.length) + matchedIndices.value.length) % matchedIndices.value.length
  return matchedIndices.value[safeCursor] ?? -1
})

const totalHeight = computed(() => draftList.value.length * ROW_H)

const visibleRange = computed(() => {
  const total = draftList.value.length
  const first = Math.max(0, Math.floor(scrollTop.value / ROW_H) - OVERSCAN)
  const count = Math.ceil(viewportHeight.value / ROW_H) + OVERSCAN * 2
  const last = Math.min(total, first + count)
  return { first, last }
})

const visibleItems = computed(() => {
  const { first, last } = visibleRange.value
  return draftList.value.slice(first, last).map((song, offset) => ({
    song,
    index: first + offset
  }))
})

const moreSortMenu: MenuProps = {
  items: [
    { key: 'title-len-asc', label: '歌名字数：短 → 长' },
    { key: 'title-len-desc', label: '歌名字数：长 → 短' },
    { type: 'divider' },
    { key: 'title-asc', label: '歌名首字母：A → Z' },
    { key: 'title-desc', label: '歌名首字母：Z → A' },
    { type: 'divider' },
    { key: 'singer-asc', label: '按歌手首字母排序' },
    { key: 'lang-group', label: '按语种聚合（热门语种优先）' },
    { key: 'genre-group', label: '按曲风聚合（热门曲风优先）' },
    { key: 'paid-top', label: '付费曲目置顶（保持组内原序）' },
    { type: 'divider' },
    { key: 'reverse', label: '反转当前顺序' }
  ]
}

function recalcViewport() {
  const el = viewportRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  viewportHeight.value = Math.max(300, Math.floor(window.innerHeight - rect.top - 24))
}

function handleScroll(e: Event) {
  const target = e.target as HTMLElement
  scrollTop.value = target.scrollTop
}

function scrollToIndex(idx: number) {
  const el = viewportRef.value
  if (!el || idx < 0 || idx >= draftList.value.length) return
  const targetTop = Math.max(0, idx * ROW_H - Math.floor(viewportHeight.value / 2) + ROW_H / 2)
  el.scrollTo({ top: targetTop, behavior: 'smooth' })
}

function jumpMatch(step: number) {
  if (matchedIndices.value.length === 0) return
  locateCursor.value = (locateCursor.value + step + matchedIndices.value.length) % matchedIndices.value.length
  const target = activeMatchIdx.value
  if (target >= 0) scrollToIndex(target)
}

function formatPaidLabel(song: SongItem): string {
  if (song.paid?.trim()) return song.paid.trim()
  if (song.sc?.trim() && song.sc.trim() !== '0') return `${song.sc.trim()}SC`
  return ''
}

function rankDelta(songId: number, currentIdx: number): number {
  const orig = savedRankMap.value.get(songId)
  if (orig === undefined) return 0
  return orig - currentIdx
}

async function fetchActiveSongs() {
  if (!streamerId.value) return
  loading.value = true
  try {
    const res = await unwrap(
      eden.api.streamers({ id: streamerId.value }).songs.get({
        query: {
          page: 1,
          pageSize: 200,
          all: true,
          includeDeleted: false
        }
      })
    )
    savedOrder.value = res.items
    draftList.value = [...res.items]
    scrollTop.value = 0
    if (viewportRef.value) viewportRef.value.scrollTop = 0
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '加载歌曲列表失败')
  } finally {
    loading.value = false
    nextTick(() => recalcViewport())
  }
}

function moveSong(index: number, targetIndex: number) {
  const clamped = Math.max(0, Math.min(draftList.value.length - 1, targetIndex))
  if (index === clamped || index < 0 || index >= draftList.value.length) return
  const arr = [...draftList.value]
  const [item] = arr.splice(index, 1)
  arr.splice(clamped, 0, item!)
  draftList.value = arr
}

function openJumpPopover(songId: number, currentIndex: number) {
  jumpPopoverId.value = songId
  jumpTargetRank.value = currentIndex + 1
}

function confirmJump(currentIndex: number) {
  if (jumpTargetRank.value === null) return
  const targetIdx = Math.max(0, Math.min(draftList.value.length - 1, Math.round(jumpTargetRank.value) - 1))
  moveSong(currentIndex, targetIdx)
  jumpPopoverId.value = null
  scrollToIndex(targetIdx)
}

function onDragStart(idx: number) {
  draggingIdx.value = idx
}

function onDragOver(e: DragEvent, idx: number) {
  e.preventDefault()
  dragOverIdx.value = idx
}

function onDrop(idx: number) {
  if (draggingIdx.value !== null && draggingIdx.value !== idx) {
    moveSong(draggingIdx.value, idx)
  }
  draggingIdx.value = null
  dragOverIdx.value = null
}

function onDragEnd() {
  draggingIdx.value = null
  dragOverIdx.value = null
}

function applyPresetSort(preset: string) {
  if (draftList.value.length < 2) return
  const arr = [...draftList.value]
  const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
  const charLen = (s: string) => [...s.trim()].length

  if (preset === 'title-len-asc') {
    arr.sort((a, b) => charLen(a.title) - charLen(b.title) || collator.compare(a.title, b.title))
    message.success('已按「歌名字数：短 → 长」重排')
  } else if (preset === 'title-len-desc') {
    arr.sort((a, b) => charLen(b.title) - charLen(a.title) || collator.compare(a.title, b.title))
    message.success('已按「歌名字数：长 → 短」重排')
  } else if (preset === 'title-asc') {
    arr.sort((a, b) => collator.compare(a.title, b.title))
    message.success('已按「歌名首字母：A → Z」重排')
  } else if (preset === 'title-desc') {
    arr.sort((a, b) => collator.compare(b.title, a.title))
    message.success('已按「歌名首字母：Z → A」重排')
  } else if (preset === 'singer-asc') {
    arr.sort((a, b) => {
      const sa = a.singer.trim()
      const sb = b.singer.trim()
      if (!sa && sb) return 1
      if (sa && !sb) return -1
      return collator.compare(sa, sb) || collator.compare(a.title, b.title)
    })
    message.success('已按「歌手首字母」重排')
  } else if (preset === 'lang-group') {
    const freq = new Map<string, number>()
    for (const s of arr) {
      const primary = songLangs(s)[0] ?? ''
      if (primary) freq.set(primary, (freq.get(primary) ?? 0) + 1)
    }
    arr.sort((a, b) => {
      const la = songLangs(a)[0] ?? ''
      const lb = songLangs(b)[0] ?? ''
      if (!la && lb) return 1
      if (la && !lb) return -1
      const diff = (freq.get(lb) ?? 0) - (freq.get(la) ?? 0)
      return diff || collator.compare(la, lb) || collator.compare(a.title, b.title)
    })
    message.success('已按「语种分组（热门优先）」重排')
  } else if (preset === 'genre-group') {
    const freq = new Map<string, number>()
    for (const s of arr) {
      const primary = songTags(s)[0] ?? ''
      if (primary) freq.set(primary, (freq.get(primary) ?? 0) + 1)
    }
    arr.sort((a, b) => {
      const ga = songTags(a)[0] ?? ''
      const gb = songTags(b)[0] ?? ''
      if (!ga && gb) return 1
      if (ga && !gb) return -1
      const diff = (freq.get(gb) ?? 0) - (freq.get(ga) ?? 0)
      return diff || collator.compare(ga, gb) || collator.compare(a.title, b.title)
    })
    message.success('已按「曲风分组（热门优先）」重排')
  } else if (preset === 'paid-top') {
    const paid = arr.filter(s => isPaidSong(s))
    const free = arr.filter(s => !isPaidSong(s))
    arr.splice(0, arr.length, ...paid, ...free)
    message.success(`已将 ${paid.length} 首付费曲目置顶`)
  } else if (preset === 'reverse') {
    arr.reverse()
    message.success('已反转当前列表顺序')
  }

  draftList.value = arr
  if (viewportRef.value) viewportRef.value.scrollTop = 0
}

function handleMoreSortClick(info: { key: string | number }) {
  applyPresetSort(String(info.key))
}

function resetOrder() {
  draftList.value = [...savedOrder.value]
  message.info('已还原为最近一次保存的顺序')
}

async function handleSaveOrder() {
  if (draftList.value.length === 0) return
  saving.value = true
  try {
    await unwrap(
      eden.api.streamers({ id: streamerId.value }).songs.reorder.post({
        orderedIds: draftList.value.map(s => s.id)
      })
    )
    savedOrder.value = [...draftList.value]
    syncStreamerRef(streamerId.value, { dirty: true })
    await loadStreamerDetail(streamerId.value).catch(() => {})
    message.success('歌曲展示顺序已保存，请记得点击顶部「发布」同步线上')
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '保存排序失败')
  } finally {
    saving.value = false
  }
}

async function handleExportExcel() {
  if (!streamerId.value) return
  exporting.value = true
  try {
    await downloadAuthenticatedFile(
      `/api/streamers/${encodeURIComponent(streamerId.value)}/songs/export`,
      `${streamerId.value}-songlist.xlsx`
    )
    message.success('歌单 Excel 已开始下载')
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '导出 Excel 失败')
  } finally {
    exporting.value = false
  }
}

onBeforeRouteLeave(() => {
  if (!isOrderDirty.value) return true
  return window.confirm('当前排序调整尚未保存，确认离开页面？')
})

watch(locateKeyword, () => {
  locateCursor.value = 0
  if (matchedIndices.value.length > 0) {
    scrollToIndex(matchedIndices.value[0]!)
  }
})

watch(streamerId, () => {
  locateKeyword.value = ''
  fetchActiveSongs()
})

onMounted(() => {
  fetchActiveSongs()
  window.addEventListener('resize', recalcViewport, { passive: true })
  nextTick(() => {
    recalcViewport()
    if (viewportRef.value) {
      resizeObserver = new ResizeObserver(() => recalcViewport())
      resizeObserver.observe(viewportRef.value)
    }
  })
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', recalcViewport)
  resizeObserver?.disconnect()
})
</script>

<template>
  <div class="space-y-3.5">
    <!-- 顶部标题与保存动作 -->
    <div class="flex flex-wrap items-end justify-between gap-4">
      <div>
        <div class="console-eyebrow">ORDER STUDIO · /{{ streamerId }}</div>
        <div class="flex items-center gap-2.5 mt-1">
          <h1 class="text-xl font-600 a-color-text m-0">调整顺序</h1>
          <ATag class="m-0! font-mono tabular-nums">{{ formatNumber(draftList.length) }} 首有效曲目</ATag>
          <ATag v-if="isOrderDirty" color="warning" class="m-0!">顺序尚未保存</ATag>
        </div>
        <p class="text-xs a-color-text-secondary mt-1 mb-0">
          采用虚拟列表渲染，支持快捷规则一键重排、拖拽微调与指定行号跳转；保存后需点击顶部「发布」生效。
        </p>
      </div>

      <ASpace wrap :size="8">
        <AButton :loading="loading" @click="fetchActiveSongs">
          <template #icon><ReloadOutlined /></template>
          刷新
        </AButton>
        <AButton :disabled="!isOrderDirty" @click="resetOrder">
          <template #icon><UndoOutlined /></template>
          还原顺序
        </AButton>
        <AButton
          type="primary"
          :loading="saving"
          :disabled="!isOrderDirty || draftList.length < 2"
          @click="handleSaveOrder"
        >
          <template #icon><SaveOutlined /></template>
          保存顺序
        </AButton>
      </ASpace>
    </div>

    <!-- 推荐导出 Excel 批量排序提示 -->
    <AAlert
      type="info"
      showIcon
      title="曲库较大时，推荐导出 Excel 在表格软件中排序后再重新导入"
      description="网页端适合做快捷规则重排或局部微调；如需大规模分组整理，建议先导出 .xlsx 歌单，在 Excel / WPS 中自由排序后通过「导入 Excel」一键更新。"
    >
      <template #action>
        <ASpace :size="6" wrap>
          <AButton size="small" :loading="exporting" :disabled="draftList.length === 0" @click="handleExportExcel">
            <template #icon><DownloadOutlined /></template>
            导出 Excel
          </AButton>
          <AButton size="small" @click="importOpen = true">
            <template #icon><UploadOutlined /></template>
            导入 Excel
          </AButton>
        </ASpace>
      </template>
    </AAlert>

    <!-- 快捷排序与定位工具条 + 虚拟列表容器 -->
    <section class="console-panel overflow-hidden">
      <div
        class="px-4 py-2.5 a-bg-fill-quaternary border-b a-border-border-secondary flex flex-wrap items-center justify-between gap-2.5"
      >
        <!-- 内置一键排序规则 -->
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="text-xs font-600 a-color-text-tertiary mr-1 inline-flex items-center gap-1">
            <SortAscendingOutlined />
            <span>快捷排序</span>
          </span>
          <AButton size="small" :disabled="draftList.length < 2" @click="applyPresetSort('title-len-asc')">
            按字数（短→长）
          </AButton>
          <AButton size="small" :disabled="draftList.length < 2" @click="applyPresetSort('title-asc')">
            按首字母（A→Z）
          </AButton>
          <AButton size="small" :disabled="draftList.length < 2" @click="applyPresetSort('lang-group')">按语种</AButton>
          <AButton size="small" :disabled="draftList.length < 2" @click="applyPresetSort('genre-group')">
            按曲风
          </AButton>
          <AButton size="small" :disabled="draftList.length < 2" @click="applyPresetSort('singer-asc')">按歌手</AButton>
          <AButton size="small" :disabled="draftList.length < 2" @click="applyPresetSort('paid-top')">付费置顶</AButton>
          <ADropdown :menu="moreSortMenu" @menuClick="handleMoreSortClick">
            <AButton size="small" :disabled="draftList.length < 2">
              更多规则
              <DownOutlined class="text-[10px]" />
            </AButton>
          </ADropdown>
        </div>

        <!-- 列表内快速定位（高亮并滚动到目标曲目，不破坏完整序列） -->
        <div class="flex items-center gap-1.5 shrink-0">
          <AInput
            v-model:value="locateKeyword"
            size="small"
            placeholder="快速定位歌名/歌手..."
            class="w-48"
            allowClear
            @pressEnter="jumpMatch(1)"
          >
            <template #prefix><SearchOutlined class="a-color-text-tertiary" /></template>
          </AInput>
          <template v-if="locateKeyword.trim()">
            <span class="text-xs font-mono a-color-text-tertiary tabular-nums">
              {{
                matchedIndices.length > 0
                  ? `${(locateCursor % matchedIndices.length) + 1}/${matchedIndices.length}`
                  : '0/0'
              }}
            </span>
            <AButton size="small" type="text" :disabled="matchedIndices.length === 0" @click="jumpMatch(-1)">
              <template #icon><ArrowUpOutlined /></template>
            </AButton>
            <AButton size="small" type="text" :disabled="matchedIndices.length === 0" @click="jumpMatch(1)">
              <template #icon><ArrowDownOutlined /></template>
            </AButton>
          </template>
        </div>
      </div>

      <ASpin :spinning="loading">
        <EmptyState
          v-if="!loading && draftList.length === 0"
          title="当前没有可排序的有效歌曲"
          description="请先在「歌曲管理」中添加或导入歌曲，再回到此处调整顺序。"
        />

        <!-- 固定行高 48px 虚拟滚动列表（千首曲库同样流畅，支持拖拽与精准跳位） -->
        <div
          v-else
          ref="viewportRef"
          class="overflow-y-auto relative"
          :style="{ height: `${viewportHeight}px` }"
          @scroll="handleScroll"
        >
          <div :style="{ height: `${totalHeight}px`, position: 'relative' }">
            <div
              :style="{
                transform: `translateY(${visibleRange.first * ROW_H}px)`,
                willChange: 'transform'
              }"
            >
              <div
                v-for="row in visibleItems"
                :key="row.song.id"
                draggable="true"
                class="h-48px px-4 border-b a-border-border-secondary flex items-center justify-between gap-3 cursor-grab active:cursor-grabbing select-none transition-colors"
                :class="[
                  draggingIdx === row.index ? 'opacity-45' : '',
                  dragOverIdx === row.index && draggingIdx !== row.index
                    ? 'a-bg-primary-bg'
                    : activeMatchIdx === row.index
                      ? 'a-bg-warning-bg'
                      : matchedIndexSet.has(row.index)
                        ? 'a-bg-primary-bg'
                        : 'a-bg-container hover:a-bg-fill-quaternary'
                ]"
                @dragstart="onDragStart(row.index)"
                @dragover="onDragOver($event, row.index)"
                @drop="onDrop(row.index)"
                @dragend="onDragEnd"
              >
                <div class="flex items-center gap-2.5 min-w-0 flex-1">
                  <HolderOutlined class="a-color-text-tertiary shrink-0" />
                  <span class="font-mono text-xs a-color-text-tertiary tabular-nums w-10 text-right shrink-0">
                    {{ row.index + 1 }}
                  </span>

                  <!-- 相对已保存位置的位移标记 -->
                  <span
                    v-if="rankDelta(row.song.id, row.index) !== 0"
                    class="font-mono text-[11px] tabular-nums w-10 shrink-0 font-600"
                    :class="rankDelta(row.song.id, row.index) > 0 ? 'a-color-success' : 'a-color-warning'"
                  >
                    {{
                      rankDelta(row.song.id, row.index) > 0
                        ? `↑${rankDelta(row.song.id, row.index)}`
                        : `↓${Math.abs(rankDelta(row.song.id, row.index))}`
                    }}
                  </span>
                  <span v-else class="w-10 shrink-0" />

                  <ATooltip :title="row.song.title" placement="topLeft">
                    <span class="ellipsis-text font-600 text-sm a-color-text max-w-260px">
                      {{ row.song.title }}
                    </span>
                  </ATooltip>

                  <ATooltip v-if="row.song.singer" :title="row.song.singer" placement="topLeft">
                    <span class="ellipsis-text text-xs a-color-text-secondary max-w-160px hidden sm:inline-block">
                      {{ row.song.singer }}
                    </span>
                  </ATooltip>

                  <div class="hidden md:flex items-center gap-1 shrink-0 ml-auto pr-2">
                    <ATag v-if="row.song.lang" class="m-0! text-[11px]!">{{ row.song.lang }}</ATag>
                    <ATag v-if="songTags(row.song)[0]" class="m-0! text-[11px]!">
                      {{ songTags(row.song)[0] }}
                    </ATag>
                    <span v-if="formatPaidLabel(row.song)" class="paid-chip text-[11px]!">
                      <CrownOutlined class="text-[10px]" />
                      <span>{{ formatPaidLabel(row.song) }}</span>
                    </span>
                  </div>
                </div>

                <div class="flex items-center gap-0.5 shrink-0">
                  <APopover
                    :open="jumpPopoverId === row.song.id"
                    trigger="click"
                    placement="left"
                    @update:open="(v: boolean) => (jumpPopoverId = v ? row.song.id : null)"
                  >
                    <template #content>
                      <div class="flex items-center gap-2">
                        <span class="text-xs a-color-text-secondary whitespace-nowrap">移至第</span>
                        <AInputNumber
                          :value="jumpTargetRank ?? undefined"
                          size="small"
                          :min="1"
                          :max="draftList.length"
                          class="w-20"
                          @change="(v: unknown) => (jumpTargetRank = typeof v === 'number' ? v : Number(v) || null)"
                          @pressEnter="confirmJump(row.index)"
                        />
                        <span class="text-xs a-color-text-secondary">位</span>
                        <AButton size="small" type="primary" @click="confirmJump(row.index)">确定</AButton>
                      </div>
                    </template>
                    <ATooltip title="移至指定行号">
                      <AButton size="small" type="text" @click="openJumpPopover(row.song.id, row.index)">
                        <template #icon><SwapOutlined /></template>
                      </AButton>
                    </ATooltip>
                  </APopover>

                  <ATooltip title="置顶">
                    <AButton size="small" type="text" :disabled="row.index === 0" @click="moveSong(row.index, 0)">
                      <template #icon><VerticalAlignTopOutlined /></template>
                    </AButton>
                  </ATooltip>
                  <ATooltip title="上移">
                    <AButton
                      size="small"
                      type="text"
                      :disabled="row.index === 0"
                      @click="moveSong(row.index, row.index - 1)"
                    >
                      <template #icon><ArrowUpOutlined /></template>
                    </AButton>
                  </ATooltip>
                  <ATooltip title="下移">
                    <AButton
                      size="small"
                      type="text"
                      :disabled="row.index === draftList.length - 1"
                      @click="moveSong(row.index, row.index + 1)"
                    >
                      <template #icon><ArrowDownOutlined /></template>
                    </AButton>
                  </ATooltip>
                  <ATooltip title="置底">
                    <AButton
                      size="small"
                      type="text"
                      :disabled="row.index === draftList.length - 1"
                      @click="moveSong(row.index, draftList.length - 1)"
                    >
                      <template #icon><VerticalAlignBottomOutlined /></template>
                    </AButton>
                  </ATooltip>
                </div>
              </div>
            </div>
          </div>
        </div>
      </ASpin>
    </section>

    <SimpleImportModal v-model:open="importOpen" :streamerId="streamerId" @imported="fetchActiveSongs" />
  </div>
</template>
