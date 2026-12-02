<script setup lang="ts">
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  CrownOutlined,
  DeleteOutlined,
  EditOutlined,
  HolderOutlined,
  OrderedListOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  UndoOutlined,
  UploadOutlined,
  VerticalAlignBottomOutlined,
  VerticalAlignTopOutlined
} from '@antdv-next/icons'
import { songTags } from '@songlist/shared'
import { App, type SegmentedProps, type TableColumnsType } from 'antdv-next'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { ApiError, eden, unwrap } from '../api/client'
import EmptyState from '../components/EmptyState.vue'
import RelativeTime from '../components/RelativeTime.vue'
import SimpleImportModal from '../components/SimpleImportModal.vue'
import SongEditorModal, { type SongItem } from '../components/SongEditorModal.vue'
import StreamerAvatar from '../components/StreamerAvatar.vue'
import { auth, loadStreamerDetail, syncStreamerRef } from '../stores/auth'
import { presetTagColor, toStreamerAccent } from '../utils/color'
import { formatDate, formatNumber } from '../utils/format'

interface TagStats {
  languages: Array<{ name: string; count: number }>
  genres: Array<{ name: string; count: number }>
  paid: { paid: number; free: number }
}

const SOURCE_LABELS: Record<string, string> = {
  manual: '手动',
  excel: 'Excel',
  starlwr: 'songlist.cc',
  '2some': '2some'
}

const BV_RE = /^BV[0-9A-Za-z]{6,}$/

const { message } = App.useApp()
const route = useRoute()
const streamerId = computed(() => String(route.params.id ?? '').toLowerCase())

const loading = ref(false)
const items = ref<SongItem[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = ref(50)

const keyword = ref('')
const debouncedKeyword = ref('')
let searchTimer: ReturnType<typeof setTimeout> | null = null

const selectedLang = ref<string | undefined>(undefined)
const selectedGenre = ref<string | undefined>(undefined)
const selectedPaid = ref<'paid' | 'free' | undefined>(undefined)
const includeDeleted = ref(false)
const showAllGenres = ref(false)

const tagStats = ref<TagStats>({
  languages: [],
  genres: [],
  paid: { paid: 0, free: 0 }
})

const editorOpen = ref(false)
const editingSong = ref<SongItem | null>(null)
const importOpen = ref(false)

const reorderMode = ref(false)
const reorderLoading = ref(false)
const reorderSaving = ref(false)
const reorderList = ref<SongItem[]>([])
const reorderDraggingIdx = ref<number | null>(null)
const reorderDragOverIdx = ref<number | null>(null)

const currentDetail = computed(() => (auth.current?.id === streamerId.value ? auth.current : null))
const streamerAccent = computed(() => toStreamerAccent(currentDetail.value?.theme))
const totalActiveSongs = computed(() => tagStats.value.paid.paid + tagStats.value.paid.free)

const visibleGenres = computed(() => (showAllGenres.value ? tagStats.value.genres : tagStats.value.genres.slice(0, 14)))

const suggestedLangs = computed(() => tagStats.value.languages.map(l => l.name))
const suggestedGenres = computed(() => tagStats.value.genres.map(g => g.name))

const hasFilter = computed(
  () =>
    Boolean(debouncedKeyword.value) ||
    Boolean(selectedLang.value) ||
    Boolean(selectedGenre.value) ||
    Boolean(selectedPaid.value) ||
    includeDeleted.value
)

const paidSegmentValue = computed<'all' | 'free' | 'paid'>(() => selectedPaid.value ?? 'all')
const paidSegmentOptions = computed<SegmentedProps['options']>(() => [
  { value: 'all', label: '全部' },
  { value: 'free', label: `免费 (${tagStats.value.paid.free})` },
  { value: 'paid', label: `付费 / SC (${tagStats.value.paid.paid})` }
])

const columns: TableColumnsType<SongItem> = [
  { title: '#', key: 'index', width: 48 },
  { title: '歌曲 / 歌手', dataIndex: 'title', key: 'title', width: 210 },
  { title: '语种', dataIndex: 'lang', key: 'lang', width: 78 },
  { title: '曲风标签', dataIndex: 'genre', key: 'genre', width: 176 },
  { title: '付费 / SC', key: 'paid', width: 96 },
  { title: '歌切与备注', key: 'extra', width: 168 },
  { title: '来源', dataIndex: 'source', key: 'source', width: 76 },
  { title: '更新时间', key: 'updatedAt', width: 98 },
  { title: '操作', key: 'actions', width: 146, fixed: 'right' }
]

function isBvid(val: string | null): boolean {
  return Boolean(val && BV_RE.test(val.trim()))
}

function activeFilterQuery(): {
  tagKind?: 'language' | 'genre' | 'paid' | 'free'
  tag?: string
} {
  if (selectedPaid.value) return { tagKind: selectedPaid.value }
  if (selectedLang.value) return { tagKind: 'language', tag: selectedLang.value }
  if (selectedGenre.value) return { tagKind: 'genre', tag: selectedGenre.value }
  return {}
}

async function fetchTags() {
  if (!streamerId.value) return
  try {
    tagStats.value = await unwrap(eden.api.streamers({ id: streamerId.value }).tags.get())
  } catch {
    /* 标签统计加载失败不阻塞主列表 */
  }
}

async function fetchSongs() {
  if (!streamerId.value) return
  loading.value = true
  try {
    const f = activeFilterQuery()
    const res = await unwrap(
      eden.api.streamers({ id: streamerId.value }).songs.get({
        query: {
          keyword: debouncedKeyword.value || undefined,
          tagKind: f.tagKind,
          tag: f.tag,
          page: page.value,
          pageSize: pageSize.value,
          includeDeleted: includeDeleted.value
        }
      })
    )
    items.value = res.items
    total.value = res.total
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '加载歌曲列表失败')
  } finally {
    loading.value = false
  }
}

async function refreshAll() {
  await Promise.all([fetchSongs(), fetchTags()])
}

function handleSearchInput(val: string) {
  keyword.value = val
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    debouncedKeyword.value = val.trim()
    page.value = 1
    fetchSongs()
  }, 300)
}

function toggleLang(name: string) {
  selectedLang.value = selectedLang.value === name ? undefined : name
  if (selectedLang.value) {
    selectedGenre.value = undefined
    selectedPaid.value = undefined
  }
  page.value = 1
  fetchSongs()
}

function toggleGenre(name: string) {
  selectedGenre.value = selectedGenre.value === name ? undefined : name
  if (selectedGenre.value) {
    selectedLang.value = undefined
    selectedPaid.value = undefined
  }
  page.value = 1
  fetchSongs()
}

function handlePaidSegmentChange(val: string | number) {
  if (val === 'paid' || val === 'free') {
    selectedPaid.value = val
    selectedLang.value = undefined
    selectedGenre.value = undefined
  } else {
    selectedPaid.value = undefined
  }
  page.value = 1
  fetchSongs()
}

function clearFilters() {
  keyword.value = ''
  debouncedKeyword.value = ''
  selectedLang.value = undefined
  selectedGenre.value = undefined
  selectedPaid.value = undefined
  includeDeleted.value = false
  page.value = 1
  fetchSongs()
}

function openCreate() {
  editingSong.value = null
  editorOpen.value = true
}

function openEdit(song: SongItem) {
  editingSong.value = song
  editorOpen.value = true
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
    await refreshAll()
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
    await refreshAll()
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '恢复失败')
  }
}

async function enterReorderMode() {
  reorderLoading.value = true
  try {
    const collected: SongItem[] = []
    let curPage = 1
    let totalActive = 0
    do {
      const res = await unwrap(
        eden.api.streamers({ id: streamerId.value }).songs.get({
          query: { page: curPage, pageSize: 200, includeDeleted: false }
        })
      )
      collected.push(...res.items)
      totalActive = res.total
      curPage++
    } while (collected.length < totalActive)

    if (collected.length < 2) {
      message.info('有效歌曲不足 2 首，无需调整顺序')
      return
    }
    reorderList.value = collected
    reorderMode.value = true
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '拉取全量歌曲失败')
  } finally {
    reorderLoading.value = false
  }
}

function moveSong(index: number, targetIndex: number) {
  if (targetIndex < 0 || targetIndex >= reorderList.value.length || index === targetIndex) return
  const arr = [...reorderList.value]
  const [item] = arr.splice(index, 1)
  arr.splice(targetIndex, 0, item!)
  reorderList.value = arr
}

function onSongDragStart(idx: number) {
  reorderDraggingIdx.value = idx
}

function onSongDragOver(e: DragEvent, idx: number) {
  e.preventDefault()
  reorderDragOverIdx.value = idx
}

function onSongDrop(idx: number) {
  if (reorderDraggingIdx.value !== null && reorderDraggingIdx.value !== idx) {
    moveSong(reorderDraggingIdx.value, idx)
  }
  reorderDraggingIdx.value = null
  reorderDragOverIdx.value = null
}

function onSongDragEnd() {
  reorderDraggingIdx.value = null
  reorderDragOverIdx.value = null
}

async function saveReorder() {
  reorderSaving.value = true
  try {
    await unwrap(
      eden.api.streamers({ id: streamerId.value }).songs.reorder.post({
        orderedIds: reorderList.value.map(s => s.id)
      })
    )
    syncStreamerRef(streamerId.value, { dirty: true })
    await loadStreamerDetail(streamerId.value).catch(() => {})
    reorderMode.value = false
    message.success('歌曲顺序已保存，请记得点击顶部「发布」同步线上')
    await fetchSongs()
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '保存排序失败')
  } finally {
    reorderSaving.value = false
  }
}

watch(streamerId, () => {
  reorderMode.value = false
  showAllGenres.value = false
  page.value = 1
  refreshAll()
})

onMounted(() => {
  refreshAll()
})

onBeforeUnmount(() => {
  if (searchTimer) clearTimeout(searchTimer)
})
</script>

<template>
  <div class="space-y-4">
    <!-- 紧凑曲库工作区标头（以 3px 主播主题色左侧细线点明身份，首屏留足表格空间） -->
    <section
      class="console-panel px-5 py-4 flex flex-wrap items-center justify-between gap-4"
      :style="{ borderLeftWidth: '3px', borderLeftColor: streamerAccent }"
    >
      <div class="flex items-center gap-3.5 min-w-0">
        <StreamerAvatar
          :uid="currentDetail?.account.uid"
          :avatar="currentDetail?.avatar"
          :avatar-manual="currentDetail?.avatarManual"
          :title="currentDetail?.title || streamerId"
          :theme="currentDetail?.theme"
          :size="42"
        />
        <div class="min-w-0">
          <div class="flex items-center gap-2 flex-wrap">
            <h1 class="text-lg font-600 a-color-text m-0 truncate">
              {{ currentDetail?.title || streamerId }}
            </h1>
            <code>/{{ streamerId }}</code>
          </div>
          <div class="flex items-center gap-2 mt-1 flex-wrap text-xs a-color-text-secondary tabular-nums">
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
            <template v-if="currentDetail?.songsUpdatedAt">
              <span class="a-color-text-tertiary">·</span>
              <span class="a-color-text-tertiary">更新于 {{ formatDate(currentDetail.songsUpdatedAt) }}</span>
            </template>
          </div>
        </div>
      </div>

      <a-space wrap :size="8">
        <a-button :loading="loading" @click="refreshAll">
          <template #icon><ReloadOutlined /></template>
          刷新
        </a-button>
        <a-button :loading="reorderLoading" :disabled="reorderMode" @click="enterReorderMode">
          <template #icon><OrderedListOutlined /></template>
          调整顺序
        </a-button>
        <a-button @click="importOpen = true">
          <template #icon><UploadOutlined /></template>
          导入 Excel
        </a-button>
        <a-button type="primary" @click="openCreate">
          <template #icon><PlusOutlined /></template>
          新增歌曲
        </a-button>
      </a-space>
    </section>

    <!-- 排序模式 -->
    <section v-if="reorderMode" class="console-panel p-5 space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-3 pb-3 border-b a-border-border-secondary">
        <div>
          <h2 class="text-base font-600 a-color-text m-0">调整歌单展示顺序</h2>
          <p class="text-xs a-color-text-secondary mt-1 mb-0">
            覆盖全部
            <strong class="a-color-text tabular-nums">{{ reorderList.length }}</strong>
            首未删除歌曲，支持直接拖拽排序或使用右侧快捷按钮。
          </p>
        </div>
        <a-space :size="8">
          <a-button @click="reorderMode = false">取消</a-button>
          <a-button type="primary" :loading="reorderSaving" @click="saveReorder">保存顺序</a-button>
        </a-space>
      </div>

      <div class="max-h-560px overflow-y-auto rounded-[6px] border a-border-border-secondary divide-y">
        <div
          v-for="(song, idx) in reorderList"
          :key="song.id"
          draggable="true"
          class="px-3.5 py-2 a-bg-container flex items-center justify-between gap-3 cursor-grab active:cursor-grabbing select-none transition-colors"
          :class="[
            reorderDraggingIdx === idx ? 'opacity-45' : '',
            reorderDragOverIdx === idx && reorderDraggingIdx !== idx ? 'a-bg-primary-bg' : 'hover:a-bg-fill-quaternary'
          ]"
          @dragstart="onSongDragStart(idx)"
          @dragover="onSongDragOver($event, idx)"
          @drop="onSongDrop(idx)"
          @dragend="onSongDragEnd"
        >
          <div class="flex items-center gap-3 min-w-0 text-sm">
            <HolderOutlined class="a-color-text-tertiary shrink-0" />
            <span class="font-mono text-xs a-color-text-tertiary tabular-nums w-9 text-right shrink-0">
              {{ idx + 1 }}
            </span>
            <span class="font-600 a-color-text truncate">{{ song.title }}</span>
            <span class="text-xs a-color-text-secondary truncate">{{ song.singer }}</span>
          </div>

          <div class="flex items-center gap-0.5 shrink-0">
            <a-button size="small" type="text" :disabled="idx === 0" title="置顶" @click="moveSong(idx, 0)">
              <template #icon><VerticalAlignTopOutlined /></template>
            </a-button>
            <a-button size="small" type="text" :disabled="idx === 0" title="上移" @click="moveSong(idx, idx - 1)">
              <template #icon><ArrowUpOutlined /></template>
            </a-button>
            <a-button
              size="small"
              type="text"
              :disabled="idx === reorderList.length - 1"
              title="下移"
              @click="moveSong(idx, idx + 1)"
            >
              <template #icon><ArrowDownOutlined /></template>
            </a-button>
            <a-button
              size="small"
              type="text"
              :disabled="idx === reorderList.length - 1"
              title="置底"
              @click="moveSong(idx, reorderList.length - 1)"
            >
              <template #icon><VerticalAlignBottomOutlined /></template>
            </a-button>
          </div>
        </div>
      </div>
    </section>

    <!-- 常规曲库检索与表格区 -->
    <section v-else class="console-panel overflow-hidden">
      <!-- 主筛选工具条 -->
      <div class="px-4 py-3 flex flex-wrap items-center justify-between gap-3 border-b a-border-border-secondary">
        <div class="flex flex-wrap items-center gap-3 flex-1 min-w-0">
          <a-input
            :value="keyword"
            placeholder="搜索歌名或歌手..."
            class="w-full sm:w-64"
            allow-clear
            @update:value="handleSearchInput"
          >
            <template #prefix><SearchOutlined class="a-color-text-tertiary" /></template>
          </a-input>

          <a-segmented
            v-if="tagStats.paid.paid > 0"
            :value="paidSegmentValue"
            :options="paidSegmentOptions"
            @change="handlePaidSegmentChange"
          />

          <label class="inline-flex items-center gap-2 text-xs a-color-text-secondary cursor-pointer select-none">
            <a-switch
              v-model:checked="includeDeleted"
              size="small"
              @change="
                () => {
                  page = 1
                  fetchSongs()
                }
              "
            />
            <span>显示已删除</span>
          </label>

          <a-button v-if="hasFilter" size="small" type="link" class="px-1!" @click="clearFilters">清除筛选</a-button>
        </div>

        <span class="text-xs a-color-text-tertiary tabular-nums shrink-0">
          匹配
          <strong class="a-color-text">{{ formatNumber(total) }}</strong>
          首
        </span>
      </div>

      <!-- 语种 / 曲风折叠筛选条 -->
      <div
        v-if="tagStats.languages.length > 0 || tagStats.genres.length > 0"
        class="px-4 py-3 a-bg-fill-quaternary border-b a-border-border-secondary space-y-2"
      >
        <div v-if="tagStats.languages.length > 0" class="flex flex-wrap items-center gap-1.5">
          <span class="text-xs font-600 a-color-text-tertiary w-10 shrink-0">语种</span>
          <button
            v-for="l in tagStats.languages"
            :key="`lang-${l.name}`"
            type="button"
            class="filter-chip"
            :class="{ 'filter-chip-active': selectedLang === l.name }"
            @click="toggleLang(l.name)"
          >
            <span>{{ l.name }}</span>
            <span class="filter-chip-count">{{ l.count }}</span>
          </button>
        </div>

        <div v-if="tagStats.genres.length > 0" class="flex flex-wrap items-center gap-1.5">
          <span class="text-xs font-600 a-color-text-tertiary w-10 shrink-0">曲风</span>
          <button
            v-for="g in visibleGenres"
            :key="`genre-${g.name}`"
            type="button"
            class="filter-chip"
            :class="{ 'filter-chip-active': selectedGenre === g.name }"
            @click="toggleGenre(g.name)"
          >
            <span>{{ g.name }}</span>
            <span class="filter-chip-count">{{ g.count }}</span>
          </button>

          <a-button
            v-if="tagStats.genres.length > 14"
            size="small"
            type="link"
            class="px-1.5! text-xs!"
            @click="showAllGenres = !showAllGenres"
          >
            {{ showAllGenres ? '收起标签' : `展开全部 ${tagStats.genres.length} 个` }}
          </a-button>
        </div>
      </div>

      <!-- 空态或歌曲表格 -->
      <EmptyState
        v-if="!loading && items.length === 0"
        :title="hasFilter ? '没有找到匹配的歌曲' : '歌单里还没有歌曲'"
        :description="
          hasFilter ? '试试更换关键词或清空当前标签筛选。' : '点击右上角「新增歌曲」或「导入 Excel」快速建立歌单。'
        "
      >
        <a-space :size="8">
          <a-button v-if="hasFilter" @click="clearFilters">清除筛选</a-button>
          <template v-else>
            <a-button @click="importOpen = true">导入 Excel</a-button>
            <a-button type="primary" @click="openCreate">新增歌曲</a-button>
          </template>
        </a-space>
      </EmptyState>

      <a-table
        v-else
        :loading="loading"
        :columns="columns"
        :data-source="items"
        row-key="id"
        size="middle"
        :pagination="{
          current: page,
          pageSize,
          total,
          showSizeChanger: true,
          pageSizeOptions: ['20', '50', '100', '200'],
          showTotal: (t: number) => `共 ${t} 首`,
          onChange: (p: number, ps: number) => {
            page = p
            pageSize = ps
            fetchSongs()
          }
        }"
        :scroll="{ x: 1096 }"
      >
        <template #bodyCell="{ column, record, index }">
          <template v-if="column.key === 'index'">
            <span class="font-mono text-xs a-color-text-tertiary tabular-nums">
              {{ (page - 1) * pageSize + index + 1 }}
            </span>
          </template>

          <template v-else-if="column.key === 'title'">
            <div class="min-w-0">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span
                  class="font-600 text-sm a-color-text"
                  :class="{ 'line-through a-color-text-tertiary! font-400': Boolean(record.deletedAt) }"
                >
                  {{ record.title }}
                </span>
                <a-tag v-if="record.deletedAt" color="error" class="m-0! text-[11px]!">已删除</a-tag>
              </div>
              <div v-if="record.singer" class="text-xs a-color-text-secondary mt-0.5 truncate">
                {{ record.singer }}
              </div>
            </div>
          </template>

          <template v-else-if="column.key === 'lang'">
            <a-tag v-if="record.lang" class="m-0!">{{ record.lang }}</a-tag>
            <span v-else class="a-color-text-tertiary">—</span>
          </template>

          <template v-else-if="column.key === 'genre'">
            <div v-if="songTags(record).length > 0" class="flex flex-wrap gap-1">
              <a-tag
                v-for="t in songTags(record)"
                :key="t"
                :color="presetTagColor(t)"
                class="m-0! cursor-pointer"
                @click="toggleGenre(t)"
              >
                {{ t }}
              </a-tag>
            </div>
            <span v-else class="a-color-text-tertiary">—</span>
          </template>

          <template v-else-if="column.key === 'paid'">
            <span v-if="record.paid || (record.sc && record.sc !== '0')" class="paid-chip">
              <CrownOutlined class="text-[11px]" />
              <span>{{ record.paid || `${record.sc}SC` }}</span>
            </span>
            <span v-else class="text-xs a-color-text-tertiary">免费</span>
          </template>

          <template v-else-if="column.key === 'extra'">
            <div class="text-xs space-y-1">
              <a
                v-if="record.video && isBvid(record.video)"
                :href="`https://www.bilibili.com/video/${record.video.trim()}`"
                target="_blank"
                rel="noopener noreferrer"
                class="bili-chip font-mono text-[11px]!"
              >
                <PlayCircleOutlined />
                <span>{{ record.video.trim() }}</span>
              </a>
              <div v-else-if="record.video" class="truncate a-color-text-secondary" :title="record.video">
                {{ record.video }}
              </div>
              <a-tooltip v-if="record.remark" :title="record.remark">
                <div class="truncate a-color-text-tertiary max-w-180px">{{ record.remark }}</div>
              </a-tooltip>
              <span v-if="!record.video && !record.remark" class="a-color-text-tertiary">—</span>
            </div>
          </template>

          <template v-else-if="column.key === 'source'">
            <a-tag class="m-0! text-[11px]!">{{ SOURCE_LABELS[record.source] ?? record.source }}</a-tag>
          </template>

          <template v-else-if="column.key === 'updatedAt'">
            <span class="text-xs a-color-text-tertiary">
              <RelativeTime :datetime="record.updatedAt" />
            </span>
          </template>

          <template v-else-if="column.key === 'actions'">
            <a-space :size="2">
              <template v-if="record.deletedAt">
                <a-button size="small" type="link" class="px-1!" @click="handleRestore(record)">
                  <template #icon><UndoOutlined /></template>
                  恢复
                </a-button>
              </template>
              <template v-else>
                <a-button size="small" type="text" @click="openEdit(record)">
                  <template #icon><EditOutlined /></template>
                  编辑
                </a-button>
                <a-popconfirm
                  :title="`确认软删「${record.title}」？（可在显示已删除中随时恢复）`"
                  ok-text="删除"
                  cancel-text="取消"
                  @confirm="handleDelete(record)"
                >
                  <a-button size="small" type="text" danger>
                    <template #icon><DeleteOutlined /></template>
                    删除
                  </a-button>
                </a-popconfirm>
              </template>
            </a-space>
          </template>
        </template>
      </a-table>
    </section>

    <SongEditorModal
      v-model:open="editorOpen"
      :streamer-id="streamerId"
      :editing-song="editingSong"
      :suggested-langs="suggestedLangs"
      :suggested-genres="suggestedGenres"
      @saved="refreshAll"
    />

    <SimpleImportModal v-model:open="importOpen" :streamer-id="streamerId" @imported="refreshAll" />
  </div>
</template>
