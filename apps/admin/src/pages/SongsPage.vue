<script setup lang="ts">
import {
  CrownOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  EyeOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  QrcodeOutlined,
  ReloadOutlined,
  SearchOutlined,
  UndoOutlined,
  UploadOutlined
} from '@antdv-next/icons'
import {
  getMissingSongFields,
  isBlankOrUnknown,
  isIncompleteSong,
  isPaidSong,
  songLangs,
  songTags
} from '@songlist/shared'
import { App, type SegmentedProps, type TableColumnsType } from 'antdv-next'
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ApiError, downloadAuthenticatedFile, eden, unwrap } from '../api/client'
import EmptyState from '../components/EmptyState.vue'
import RelativeTime from '../components/RelativeTime.vue'
import SimpleImportModal from '../components/SimpleImportModal.vue'
import SongEditorModal, { type SongItem } from '../components/SongEditorModal.vue'
import StreamerAvatar from '../components/StreamerAvatar.vue'
import StreamerQrModal from '../components/StreamerQrModal.vue'
import { useAutoHeightATable } from '../composables/useAutoHeightATable'
import { auth, loadStreamerDetail, syncStreamerRef } from '../stores/auth'
import { presetTagColor, toStreamerAccent } from '../utils/color'
import { formatDate, formatNumber } from '../utils/format'

const SOURCE_LABELS: Record<string, string> = {
  manual: '手动',
  excel: 'Excel',
  starlwr: 'songlist.cc',
  '2some': '2some'
}

const BV_RE = /^BV[0-9A-Za-z]{6,}$/

const { message } = App.useApp()
const route = useRoute()
const router = useRouter()
const streamerId = computed(() => String(route.params.id ?? '').toLowerCase())

const { bindTableWrapper, scrollY, containerWidth, recalc } = useAutoHeightATable({
  hasPagination: false,
  bottomGap: 24,
  minHeight: 280
})

const loading = ref(false)
const exporting = ref(false)
const allSongs = ref<SongItem[]>([])

type CompletenessMode = 'all' | 'incomplete-first' | 'incomplete-only'

const keyword = ref('')
const selectedLang = ref<string | undefined>(undefined)
const selectedGenre = ref<string | undefined>(undefined)
const selectedPaid = ref<'paid' | 'free' | undefined>(undefined)
const completenessMode = ref<CompletenessMode>('all')
const includeDeleted = ref(false)
const showAllGenres = ref(false)

const editorOpen = ref(false)
const editingSong = ref<SongItem | null>(null)
const importOpen = ref(false)
const qrOpen = ref(false)

const currentDetail = computed(() => (auth.current?.id === streamerId.value ? auth.current : null))
const streamerAccent = computed(() => toStreamerAccent(currentDetail.value?.theme))

/** 全部未软删歌曲（用于前端实时聚合语种、曲风与付费统计） */
const activeSongs = computed(() => allSongs.value.filter(s => !s.deletedAt))

const tagStats = computed(() => {
  const langMap = new Map<string, number>()
  const genreMap = new Map<string, number>()
  let paidCount = 0
  let freeCount = 0

  for (const s of activeSongs.value) {
    for (const l of songLangs(s)) {
      if (isBlankOrUnknown(l)) continue
      langMap.set(l, (langMap.get(l) ?? 0) + 1)
    }
    for (const g of songTags(s)) {
      if (isBlankOrUnknown(g)) continue
      genreMap.set(g, (genreMap.get(g) ?? 0) + 1)
    }
    if (isPaidSong(s)) paidCount++
    else freeCount++
  }

  const sortDesc = (a: { name: string; count: number }, b: { name: string; count: number }) =>
    b.count - a.count || a.name.localeCompare(b.name, 'zh-CN')

  return {
    languages: [...langMap.entries()].map(([name, count]) => ({ name, count })).sort(sortDesc),
    genres: [...genreMap.entries()].map(([name, count]) => ({ name, count })).sort(sortDesc),
    paid: { paid: paidCount, free: freeCount }
  }
})

const incompleteCount = computed(() => activeSongs.value.filter(isIncompleteSong).length)

/** 全前端瞬时组合筛选（一次请求全量拉取，不反复请求后端） */
const filteredSongs = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  const lang = selectedLang.value
  const genre = selectedGenre.value
  const paid = selectedPaid.value
  const showDeleted = includeDeleted.value
  const compMode = completenessMode.value

  const matched = allSongs.value.filter(s => {
    if (!showDeleted && s.deletedAt) return false
    if (compMode === 'incomplete-only' && !isIncompleteSong(s)) return false
    if (paid === 'paid' && !isPaidSong(s)) return false
    if (paid === 'free' && isPaidSong(s)) return false
    if (lang && !songLangs(s).includes(lang)) return false
    if (genre && !songTags(s).includes(genre)) return false
    if (kw) {
      const hay = `${s.title}\n${s.singer}\n${s.lang}\n${s.genre}\n${s.remark ?? ''}\n${s.paid ?? ''}`.toLowerCase()
      if (!hay.includes(kw)) return false
    }
    return true
  })

  if (compMode === 'incomplete-first') {
    // 信息不完整歌曲置顶，保留组内原有顺序
    return [...matched].sort((a, b) => Number(isIncompleteSong(b)) - Number(isIncompleteSong(a)))
  }
  return matched
})

const totalActiveSongs = computed(() => activeSongs.value.length)
const visibleGenres = computed(() => (showAllGenres.value ? tagStats.value.genres : tagStats.value.genres.slice(0, 14)))
const suggestedLangs = computed(() => tagStats.value.languages.map(l => l.name))
const suggestedGenres = computed(() => tagStats.value.genres.map(g => g.name))
const langCountsMap = computed(() => Object.fromEntries(tagStats.value.languages.map(l => [l.name, l.count])))
const genreCountsMap = computed(() => Object.fromEntries(tagStats.value.genres.map(g => [g.name, g.count])))

const hasFilter = computed(
  () =>
    Boolean(keyword.value.trim()) ||
    Boolean(selectedLang.value) ||
    Boolean(selectedGenre.value) ||
    Boolean(selectedPaid.value) ||
    completenessMode.value !== 'all' ||
    includeDeleted.value
)

const completenessSegmentOptions = computed<SegmentedProps['options']>(() => [
  { value: 'all', label: '全部信息' },
  { value: 'incomplete-first', label: `待完善优先 (${incompleteCount.value})` },
  { value: 'incomplete-only', label: `仅看待完善 (${incompleteCount.value})` }
])

const paidSegmentValue = computed<'all' | 'free' | 'paid'>(() => selectedPaid.value ?? 'all')
const paidSegmentOptions = computed<SegmentedProps['options']>(() => [
  { value: 'all', label: '全部' },
  { value: 'free', label: `免费 (${tagStats.value.paid.free})` },
  { value: 'paid', label: `付费 (${tagStats.value.paid.paid})` }
])

/** 虚拟滚动要求每列明确宽度且单元格严格单行不换行（合计 1152px，主流桌面宽屏一屏完整展示） */
const columns: TableColumnsType<SongItem> = [
  { title: '#', key: 'index', width: 48 },
  { title: '歌名', dataIndex: 'title', key: 'title', width: 184, ellipsis: { showTitle: false } },
  { title: '歌手', dataIndex: 'singer', key: 'singer', width: 128, ellipsis: { showTitle: false } },
  { title: '语种', dataIndex: 'lang', key: 'lang', width: 76, ellipsis: { showTitle: false } },
  { title: '曲风标签', dataIndex: 'genre', key: 'genre', width: 168 },
  { title: '付费', key: 'paid', width: 92, ellipsis: { showTitle: false } },
  { title: '歌切 / 备注', key: 'extra', width: 160, ellipsis: { showTitle: false } },
  { title: '来源', dataIndex: 'source', key: 'source', width: 72 },
  { title: '更新时间', key: 'updatedAt', width: 88 },
  { title: '操作', key: 'actions', width: 136, fixed: 'end' }
]

const COL_TOTAL_WIDTH = 48 + 184 + 128 + 76 + 168 + 92 + 160 + 72 + 88 + 136
const scrollX = computed(() => Math.max(containerWidth.value, COL_TOTAL_WIDTH))

function isBvid(val: string | null): boolean {
  return Boolean(val && BV_RE.test(val.trim()))
}

function formatPaidLabel(song: SongItem): string {
  if (song.paid?.trim()) return song.paid.trim()
  if (song.sc?.trim() && song.sc.trim() !== '0') return `${song.sc.trim()}SC`
  return ''
}

async function fetchAllSongs() {
  if (!streamerId.value) return
  loading.value = true
  try {
    const res = await unwrap(
      eden.api.streamers({ id: streamerId.value }).songs.get({
        query: {
          page: 1,
          pageSize: 200,
          all: true,
          includeDeleted: true
        }
      })
    )
    allSongs.value = res.items
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '加载歌曲列表失败')
  } finally {
    loading.value = false
    nextTick(() => recalc())
  }
}

function toggleLang(name: string) {
  selectedLang.value = selectedLang.value === name ? undefined : name
}

function toggleGenre(name: string) {
  selectedGenre.value = selectedGenre.value === name ? undefined : name
}

function handlePaidSegmentChange(val: string | number) {
  if (val === 'paid' || val === 'free') {
    selectedPaid.value = val
  } else {
    selectedPaid.value = undefined
  }
}

function handleCompletenessChange(val: string | number) {
  if (val === 'incomplete-first' || val === 'incomplete-only') {
    completenessMode.value = val
  } else {
    completenessMode.value = 'all'
  }
}

function clearFilters() {
  keyword.value = ''
  selectedLang.value = undefined
  selectedGenre.value = undefined
  selectedPaid.value = undefined
  completenessMode.value = 'all'
  includeDeleted.value = false
}

function displaySongGenres(song: SongItem): string[] {
  return songTags(song).filter(t => !isBlankOrUnknown(t))
}

function openCreate() {
  editingSong.value = null
  editorOpen.value = true
}

function openEdit(song: SongItem) {
  editingSong.value = song
  editorOpen.value = true
}

function openPreviewTab() {
  if (!streamerId.value) return
  const resolved = router.resolve({ name: 'streamer-preview', params: { id: streamerId.value } })
  window.open(resolved.href, '_blank', 'noopener')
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

async function handleDelete(song: SongItem) {
  try {
    await unwrap(
      eden.api
        .streamers({ id: streamerId.value })
        .songs({ songId: String(song.id) })
        .delete()
    )
    syncStreamerRef(streamerId.value, { dirty: true })
    await loadStreamerDetail(streamerId.value).catch(() => {})
    message.success(`已软删「${song.title}」，可开启「显示已删除」随时恢复`)
    await fetchAllSongs()
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '删除失败')
  }
}

async function handleRestore(song: SongItem) {
  try {
    await unwrap(
      eden.api
        .streamers({ id: streamerId.value })
        .songs({ songId: String(song.id) })
        .restore.post()
    )
    syncStreamerRef(streamerId.value, { dirty: true })
    await loadStreamerDetail(streamerId.value).catch(() => {})
    message.success(`已恢复「${song.title}」`)
    await fetchAllSongs()
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '恢复失败')
  }
}

watch(showAllGenres, () => {
  nextTick(() => recalc())
})

watch(streamerId, () => {
  showAllGenres.value = false
  clearFilters()
  fetchAllSongs()
})

onMounted(() => {
  fetchAllSongs()
})
</script>

<template>
  <div class="space-y-3.5">
    <!-- 紧凑曲库工作区标头（以 3px 主播主题色左侧细线点明身份，留足内部滚动表格高度） -->
    <section
      class="console-panel px-5 py-3.5 flex flex-wrap items-center justify-between gap-3.5"
      :style="{ borderLeftWidth: '3px', borderLeftColor: streamerAccent }"
    >
      <div class="flex items-center gap-3.5 min-w-0">
        <StreamerAvatar
          :uid="currentDetail?.account.uid"
          :avatar="currentDetail?.avatar"
          :avatarManual="currentDetail?.avatarManual"
          :title="currentDetail?.title || streamerId"
          :theme="currentDetail?.theme"
          :size="40"
        />
        <div class="min-w-0">
          <div class="flex items-center gap-2 flex-wrap">
            <h1 class="text-lg font-600 a-color-text m-0 truncate">
              {{ currentDetail?.title || streamerId }}
            </h1>
            <code>/{{ streamerId }}</code>
          </div>
          <div class="flex items-center gap-2 mt-0.5 flex-wrap text-xs a-color-text-secondary tabular-nums">
            <span>
              <strong class="a-color-text">{{ formatNumber(totalActiveSongs) }}</strong>
              首有效歌曲
            </span>
            <span class="a-color-text-tertiary">·</span>
            <span>{{ tagStats.languages.length }} 语种</span>
            <span class="a-color-text-tertiary">·</span>
            <span>{{ tagStats.genres.length }} 曲风</span>
            <template v-if="tagStats.paid.paid > 0">
              <span class="a-color-text-tertiary">·</span>
              <span style="color: var(--studio-ochre)" class="font-600">{{ tagStats.paid.paid }} 首付费</span>
            </template>
            <template v-if="incompleteCount > 0">
              <span class="a-color-text-tertiary">·</span>
              <span class="a-color-warning font-600">{{ incompleteCount }} 首待完善</span>
            </template>
            <template v-if="currentDetail?.songsUpdatedAt">
              <span class="a-color-text-tertiary">·</span>
              <span class="a-color-text-tertiary">更新于 {{ formatDate(currentDetail.songsUpdatedAt) }}</span>
            </template>
          </div>
        </div>
      </div>

      <ASpace wrap :size="8">
        <AButton :loading="loading" @click="fetchAllSongs">
          <template #icon><ReloadOutlined /></template>
          刷新
        </AButton>
        <AButton @click="openPreviewTab">
          <template #icon><EyeOutlined /></template>
          预览
        </AButton>
        <AButton @click="qrOpen = true">
          <template #icon><QrcodeOutlined /></template>
          二维码
        </AButton>
        <AButton :loading="exporting" :disabled="totalActiveSongs === 0" @click="handleExportExcel">
          <template #icon><DownloadOutlined /></template>
          导出 Excel
        </AButton>
        <AButton @click="importOpen = true">
          <template #icon><UploadOutlined /></template>
          导入 Excel
        </AButton>
        <AButton type="primary" @click="openCreate">
          <template #icon><PlusOutlined /></template>
          新增歌曲
        </AButton>
      </ASpace>
    </section>

    <!-- 曲库筛选与虚拟滚动表格容器（所有筛选前端瞬时生效，滚动仅发生在表格内部） -->
    <section class="console-panel overflow-hidden">
      <!-- 主筛选工具条 -->
      <div class="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 border-b a-border-border-secondary">
        <div class="flex flex-wrap items-center gap-3 flex-1 min-w-0">
          <AInput v-model:value="keyword" placeholder="搜索歌名、歌手、标签或备注..." class="w-full sm:w-64" allowClear>
            <template #prefix><SearchOutlined class="a-color-text-tertiary" /></template>
          </AInput>

          <ASegmented
            v-if="tagStats.paid.paid > 0"
            :value="paidSegmentValue"
            :options="paidSegmentOptions"
            @change="handlePaidSegmentChange"
          />

          <ATooltip title="按歌手、语种、曲风是否已填写判断歌曲信息完整性">
            <ASegmented
              v-if="incompleteCount > 0 || completenessMode !== 'all'"
              :value="completenessMode"
              :options="completenessSegmentOptions"
              @change="handleCompletenessChange"
            />
          </ATooltip>

          <label class="inline-flex items-center gap-2 text-xs a-color-text-secondary cursor-pointer select-none">
            <ASwitch
              :checked="includeDeleted"
              size="small"
              @change="(checked: unknown) => (includeDeleted = Boolean(checked))"
            />
            <span>显示已删除</span>
          </label>

          <AButton v-if="hasFilter" size="small" type="link" class="px-1!" @click="clearFilters">清除筛选</AButton>
        </div>

        <span class="text-xs a-color-text-tertiary tabular-nums shrink-0">
          显示
          <strong class="a-color-text">{{ formatNumber(filteredSongs.length) }}</strong>
          / {{ formatNumber(includeDeleted ? allSongs.length : totalActiveSongs) }} 首
        </span>
      </div>

      <!-- 语种 / 曲风筛选条（使用 Antdv-Next 官方 AButton outlined/solid 变体，提供明确的可点击视觉引导） -->
      <div
        v-if="tagStats.languages.length > 0 || tagStats.genres.length > 0"
        class="px-4 py-2.5 a-bg-fill-quaternary border-b a-border-border-secondary space-y-2"
      >
        <div v-if="tagStats.languages.length > 0" class="flex flex-wrap items-center gap-1.5">
          <span class="text-xs font-600 a-color-text-tertiary w-10 shrink-0">语种</span>
          <AButton
            v-for="l in tagStats.languages"
            :key="`lang-${l.name}`"
            size="small"
            :autoInsertSpace="false"
            :color="selectedLang === l.name ? 'primary' : 'default'"
            :variant="selectedLang === l.name ? 'solid' : 'outlined'"
            @click="toggleLang(l.name)"
          >
            <span>{{ l.name }}</span>
            <span class="ml-1 text-[11px] opacity-70 tabular-nums">{{ l.count }}</span>
          </AButton>
        </div>

        <div v-if="tagStats.genres.length > 0" class="flex flex-wrap items-center gap-1.5">
          <span class="text-xs font-600 a-color-text-tertiary w-10 shrink-0">曲风</span>
          <AButton
            v-for="g in visibleGenres"
            :key="`genre-${g.name}`"
            size="small"
            :autoInsertSpace="false"
            :color="selectedGenre === g.name ? 'primary' : 'default'"
            :variant="selectedGenre === g.name ? 'solid' : 'outlined'"
            @click="toggleGenre(g.name)"
          >
            <span>{{ g.name }}</span>
            <span class="ml-1 text-[11px] opacity-70 tabular-nums">{{ g.count }}</span>
          </AButton>

          <AButton
            v-if="tagStats.genres.length > 14"
            size="small"
            type="link"
            class="px-1.5! text-xs!"
            @click="showAllGenres = !showAllGenres"
          >
            {{ showAllGenres ? '收起标签' : `展开全部 ${tagStats.genres.length} 个` }}
          </AButton>
        </div>
      </div>

      <!-- 空态或虚拟滚动歌曲表格 -->
      <EmptyState
        v-if="!loading && filteredSongs.length === 0"
        :title="hasFilter ? '没有找到匹配的歌曲' : '歌单里还没有歌曲'"
        :description="
          hasFilter ? '试试更换关键词或清空当前标签筛选。' : '点击右上角「新增歌曲」或「导入 Excel」快速建立歌单。'
        "
      >
        <ASpace :size="8">
          <AButton v-if="hasFilter" @click="clearFilters">清除筛选</AButton>
          <template v-else>
            <AButton @click="importOpen = true">导入 Excel</AButton>
            <AButton type="primary" @click="openCreate">新增歌曲</AButton>
          </template>
        </ASpace>
      </EmptyState>

      <div v-else :ref="bindTableWrapper" class="w-full">
        <ATable
          virtual
          :loading="loading"
          :columns="columns"
          :dataSource="filteredSongs"
          rowKey="id"
          size="middle"
          :pagination="false"
          :scroll="{ x: scrollX, y: scrollY }"
        >
          <template #bodyCell="{ column, record, index }">
            <template v-if="column.key === 'index'">
              <span class="font-mono text-xs a-color-text-tertiary tabular-nums whitespace-nowrap">
                {{ index + 1 }}
              </span>
            </template>

            <template v-else-if="column.key === 'title'">
              <div class="flex items-center gap-1.5 min-w-0">
                <ATooltip :title="record.title" placement="topLeft">
                  <span
                    class="ellipsis-text font-600 text-sm a-color-text"
                    :class="{ 'line-through a-color-text-tertiary! font-400': Boolean(record.deletedAt) }"
                  >
                    {{ record.title }}
                  </span>
                </ATooltip>
                <ATag v-if="record.deletedAt" color="error" class="m-0! text-[10px]! leading-16px! px-1! shrink-0">
                  已删
                </ATag>
                <ATooltip
                  v-else-if="isIncompleteSong(record)"
                  :title="`缺少：${getMissingSongFields(record).join('、')}`"
                >
                  <ATag color="warning" class="m-0! text-[10px]! leading-16px! px-1! shrink-0">待完善</ATag>
                </ATooltip>
              </div>
            </template>

            <template v-else-if="column.key === 'singer'">
              <ATooltip v-if="!isBlankOrUnknown(record.singer)" :title="record.singer" placement="topLeft">
                <span class="ellipsis-text text-xs a-color-text-secondary">{{ record.singer }}</span>
              </ATooltip>
              <ATooltip v-else title="未填写有效歌手，可点击编辑补充" placement="topLeft">
                <span class="text-xs a-color-warning">
                  {{ record.singer.trim() === '未知' ? '未知' : '未填' }}
                </span>
              </ATooltip>
            </template>

            <template v-else-if="column.key === 'lang'">
              <ATooltip v-if="!isBlankOrUnknown(record.lang)" :title="record.lang" placement="topLeft">
                <ATag class="m-0! max-w-full ellipsis-text">{{ record.lang }}</ATag>
              </ATooltip>
              <ATooltip v-else title="未填写有效语种，可点击编辑补充" placement="topLeft">
                <span class="text-xs a-color-warning">
                  {{ record.lang.trim() === '未知' ? '未知' : '未填' }}
                </span>
              </ATooltip>
            </template>

            <template v-else-if="column.key === 'genre'">
              <div
                v-if="displaySongGenres(record).length > 0"
                class="flex items-center flex-nowrap gap-1 overflow-hidden"
              >
                <ATag
                  v-for="t in displaySongGenres(record).slice(0, 2)"
                  :key="t"
                  :color="presetTagColor(t)"
                  class="m-0! cursor-pointer shrink-0"
                  @click="toggleGenre(t)"
                >
                  {{ t }}
                </ATag>
                <ATooltip v-if="displaySongGenres(record).length > 2" :title="displaySongGenres(record).join(' / ')">
                  <ATag class="m-0! shrink-0 tabular-nums">+{{ displaySongGenres(record).length - 2 }}</ATag>
                </ATooltip>
              </div>
              <ATooltip v-else title="未填写曲风标签，可点击编辑补充" placement="topLeft">
                <span class="text-xs a-color-warning">未填</span>
              </ATooltip>
            </template>

            <template v-else-if="column.key === 'paid'">
              <ATooltip v-if="formatPaidLabel(record)" :title="formatPaidLabel(record)" placement="topLeft">
                <span class="paid-chip max-w-full overflow-hidden">
                  <CrownOutlined class="text-[11px] shrink-0" />
                  <span class="ellipsis-text">{{ formatPaidLabel(record) }}</span>
                </span>
              </ATooltip>
              <span v-else class="text-xs a-color-text-tertiary whitespace-nowrap">免费</span>
            </template>

            <template v-else-if="column.key === 'extra'">
              <div class="flex items-center flex-nowrap gap-1.5 min-w-0 overflow-hidden text-xs">
                <ATooltip v-if="record.video && isBvid(record.video)" :title="`打开 B 站歌切 ${record.video.trim()}`">
                  <a
                    :href="`https://www.bilibili.com/video/${record.video.trim()}`"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="bili-chip shrink-0 text-[11px]!"
                  >
                    <PlayCircleOutlined />
                    <span>歌切</span>
                  </a>
                </ATooltip>
                <ATooltip v-else-if="record.video" :title="record.video" placement="topLeft">
                  <span class="ellipsis-text a-color-text-secondary shrink-0 max-w-72px">{{ record.video }}</span>
                </ATooltip>

                <ATooltip v-if="record.remark" :title="record.remark" placement="topLeft">
                  <span class="ellipsis-text a-color-text-tertiary">{{ record.remark }}</span>
                </ATooltip>

                <span v-if="!record.video && !record.remark" class="a-color-text-tertiary">—</span>
              </div>
            </template>

            <template v-else-if="column.key === 'source'">
              <ATag class="m-0! text-[11px]! whitespace-nowrap">
                {{ SOURCE_LABELS[record.source] ?? record.source }}
              </ATag>
            </template>

            <template v-else-if="column.key === 'updatedAt'">
              <span class="text-xs a-color-text-tertiary whitespace-nowrap">
                <RelativeTime :datetime="record.updatedAt" />
              </span>
            </template>

            <template v-else-if="column.key === 'actions'">
              <ASpace :size="2" class="whitespace-nowrap">
                <template v-if="record.deletedAt">
                  <AButton size="small" type="link" class="px-1!" @click="handleRestore(record)">
                    <template #icon><UndoOutlined /></template>
                    恢复
                  </AButton>
                </template>
                <template v-else>
                  <AButton size="small" type="text" @click="openEdit(record)">
                    <template #icon><EditOutlined /></template>
                    编辑
                  </AButton>
                  <APopconfirm
                    :title="`确认软删「${record.title}」？（可在显示已删除中随时恢复）`"
                    okText="删除"
                    cancelText="取消"
                    @confirm="handleDelete(record)"
                  >
                    <AButton size="small" type="text" danger>
                      <template #icon><DeleteOutlined /></template>
                      删除
                    </AButton>
                  </APopconfirm>
                </template>
              </ASpace>
            </template>
          </template>
        </ATable>
      </div>
    </section>

    <SongEditorModal
      v-model:open="editorOpen"
      :streamerId="streamerId"
      :editingSong="editingSong"
      :suggestedLangs="suggestedLangs"
      :suggestedGenres="suggestedGenres"
      :langCounts="langCountsMap"
      :genreCounts="genreCountsMap"
      @saved="fetchAllSongs"
    />

    <SimpleImportModal v-model:open="importOpen" :streamerId="streamerId" @imported="fetchAllSongs" />

    <StreamerQrModal
      v-model:open="qrOpen"
      :streamerId="streamerId"
      :title="currentDetail?.title || streamerId"
      :theme="currentDetail?.theme"
      :themeForced="currentDetail?.themeForced"
      :uid="currentDetail?.account.uid"
      :avatar="currentDetail?.avatar"
      :avatarManual="currentDetail?.avatarManual"
    />
  </div>
</template>
