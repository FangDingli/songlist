<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { message, type TableColumnsType } from 'antdv-next'
import { songTags } from '@songlist/shared'
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  OrderedListOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  UploadOutlined,
  VerticalAlignTopOutlined,
} from '@antdv-next/icons'
import { ApiError, eden, unwrap } from '../api/client'
import { loadStreamerDetail, syncStreamerRef } from '../stores/auth'
import { formatDateTime } from '../utils/format'
import EmptyState from '../components/EmptyState.vue'
import SimpleImportModal from '../components/SimpleImportModal.vue'
import SongEditorModal, { type SongItem } from '../components/SongEditorModal.vue'

interface TagStats {
  languages: Array<{ name: string; count: number }>
  genres: Array<{ name: string; count: number }>
  paid: { paid: number; free: number }
}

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

const tagStats = ref<TagStats>({
  languages: [],
  genres: [],
  paid: { paid: 0, free: 0 },
})

const editorOpen = ref(false)
const editingSong = ref<SongItem | null>(null)
const importOpen = ref(false)

const reorderMode = ref(false)
const reorderLoading = ref(false)
const reorderSaving = ref(false)
const reorderList = ref<SongItem[]>([])

const totalActiveSongs = computed(() => tagStats.value.paid.paid + tagStats.value.paid.free)

const hasFilter = computed(
  () =>
    Boolean(debouncedKeyword.value)
    || Boolean(selectedLang.value)
    || Boolean(selectedGenre.value)
    || Boolean(selectedPaid.value)
    || includeDeleted.value,
)

const columns: TableColumnsType<SongItem> = [
  { title: '#', key: 'index', width: 64 },
  { title: '歌名', dataIndex: 'title', key: 'title', width: 210 },
  { title: '歌手', dataIndex: 'singer', key: 'singer', width: 140 },
  { title: '语种', dataIndex: 'lang', key: 'lang', width: 100 },
  { title: '类型', dataIndex: 'genre', key: 'genre', width: 180 },
  { title: '付费 / SC', key: 'paid', width: 110 },
  { title: '歌切 / 备注', key: 'extra', width: 160 },
  { title: '来源', dataIndex: 'source', key: 'source', width: 88 },
  { title: '更新时间', key: 'updatedAt', width: 160 },
  { title: '操作', key: 'actions', width: 132, fixed: 'right' },
]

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
    /* 计数加载失败不阻塞列表 */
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
          includeDeleted: includeDeleted.value,
        },
      }),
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

function onLangChange(val: string | undefined) {
  selectedLang.value = val
  if (val) {
    selectedGenre.value = undefined
    selectedPaid.value = undefined
  }
  page.value = 1
  fetchSongs()
}

function onGenreChange(val: string | undefined) {
  selectedGenre.value = val
  if (val) {
    selectedLang.value = undefined
    selectedPaid.value = undefined
  }
  page.value = 1
  fetchSongs()
}

function onPaidChange(val: 'paid' | 'free' | undefined) {
  selectedPaid.value = val
  if (val) {
    selectedLang.value = undefined
    selectedGenre.value = undefined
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
      eden.api.streamers({ id: streamerId.value }).songs({ songId: String(song.id) }).delete(),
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
      eden.api.streamers({ id: streamerId.value }).songs({ songId: String(song.id) }).restore.post(),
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
          query: { page: curPage, pageSize: 200, includeDeleted: false },
        }),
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
  if (targetIndex < 0 || targetIndex >= reorderList.value.length) return
  const arr = [...reorderList.value]
  const [item] = arr.splice(index, 1)
  arr.splice(targetIndex, 0, item!)
  reorderList.value = arr
}

async function saveReorder() {
  reorderSaving.value = true
  try {
    await unwrap(
      eden.api.streamers({ id: streamerId.value }).songs.reorder.post({
        orderedIds: reorderList.value.map((s) => s.id),
      }),
    )
    syncStreamerRef(streamerId.value, { dirty: true })
    await loadStreamerDetail(streamerId.value).catch(() => {})
    reorderMode.value = false
    message.success('歌曲顺序已保存（记得点击顶部「发布」同步线上）')
    await fetchSongs()
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '保存排序失败')
  } finally {
    reorderSaving.value = false
  }
}

watch(streamerId, () => {
  reorderMode.value = false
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
    <!-- 顶部统计概览条 -->
    <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
      <div class="studio-surface px-4 py-3">
        <div class="text-xs studio-text-muted">有效歌曲</div>
        <div class="text-lg font-700 studio-text mt-0.5">{{ totalActiveSongs }} 首</div>
      </div>
      <div class="studio-surface px-4 py-3">
        <div class="text-xs studio-text-muted">语种分类</div>
        <div class="text-lg font-700 studio-text mt-0.5">{{ tagStats.languages.length }} 种</div>
      </div>
      <div class="studio-surface px-4 py-3">
        <div class="text-xs studio-text-muted">曲风标签</div>
        <div class="text-lg font-700 studio-text mt-0.5">{{ tagStats.genres.length }} 个</div>
      </div>
      <div class="studio-surface px-4 py-3">
        <div class="text-xs studio-text-muted">付费 / 免费</div>
        <div class="text-lg font-700 studio-text mt-0.5">
          {{ tagStats.paid.paid }}
          <span class="text-xs font-400 studio-text-muted">/ {{ tagStats.paid.free }}</span>
        </div>
      </div>
    </div>

    <!-- 排序模式 -->
    <div v-if="reorderMode" class="studio-surface p-4 sm:p-5 space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="text-base font-600 studio-text m-0">调整歌单顺序</h3>
          <p class="text-xs studio-text-secondary mt-0.5 mb-0">
            覆盖全部 {{ reorderList.length }} 首未删除歌曲，保存后将按当前顺序生成静态歌单。
          </p>
        </div>
        <a-space>
          <a-button @click="reorderMode = false">取消</a-button>
          <a-button type="primary" :loading="reorderSaving" @click="saveReorder">
            保存顺序
          </a-button>
        </a-space>
      </div>

      <div class="max-h-560px overflow-y-auto divide-y studio-border border studio-border rounded-xl">
        <div
          v-for="(song, idx) in reorderList"
          :key="song.id"
          class="px-3.5 py-2.5 flex items-center justify-between gap-2 transition-colors hover:bg-blue-500/5"
        >
          <div class="flex items-center gap-3 min-w-0 text-sm">
            <span class="font-mono text-xs studio-text-muted w-9 text-right shrink-0">{{ idx + 1 }}</span>
            <span class="font-500 studio-text truncate">{{ song.title }}</span>
            <span class="studio-text-secondary truncate">{{ song.singer }}</span>
          </div>
          <a-space size="small" class="shrink-0">
            <a-button size="small" :disabled="idx === 0" title="置顶" @click="moveSong(idx, 0)">
              <template #icon><VerticalAlignTopOutlined /></template>
            </a-button>
            <a-button size="small" :disabled="idx === 0" title="上移" @click="moveSong(idx, idx - 1)">
              <template #icon><ArrowUpOutlined /></template>
            </a-button>
            <a-button
              size="small"
              :disabled="idx === reorderList.length - 1"
              title="下移"
              @click="moveSong(idx, idx + 1)"
            >
              <template #icon><ArrowDownOutlined /></template>
            </a-button>
          </a-space>
        </div>
      </div>
    </div>

    <!-- 常规列表模式 -->
    <template v-else>
      <div class="studio-surface p-3.5 sm:px-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <a-space wrap>
            <a-input
              :value="keyword"
              placeholder="搜索歌名或歌手..."
              class="w-56"
              allow-clear
              @update:value="handleSearchInput"
            >
              <template #prefix><SearchOutlined class="studio-text-muted" /></template>
            </a-input>

            <a-select
              :value="selectedLang"
              allow-clear
              placeholder="语种筛选"
              class="w-34"
              @change="onLangChange"
            >
              <a-select-option v-for="l in tagStats.languages" :key="l.name" :value="l.name">
                {{ l.name }} ({{ l.count }})
              </a-select-option>
            </a-select>

            <a-select
              :value="selectedGenre"
              allow-clear
              placeholder="类型筛选"
              class="w-34"
              @change="onGenreChange"
            >
              <a-select-option v-for="g in tagStats.genres" :key="g.name" :value="g.name">
                {{ g.name }} ({{ g.count }})
              </a-select-option>
            </a-select>

            <a-select
              :value="selectedPaid"
              allow-clear
              placeholder="付费状态"
              class="w-34"
              @change="onPaidChange"
            >
              <a-select-option value="paid">付费/SC ({{ tagStats.paid.paid }})</a-select-option>
              <a-select-option value="free">免费 ({{ tagStats.paid.free }})</a-select-option>
            </a-select>

            <label class="inline-flex items-center gap-1.5 text-xs studio-text-secondary cursor-pointer select-none">
              <a-switch
                v-model:checked="includeDeleted"
                size="small"
                @change="() => { page = 1; fetchSongs() }"
              />
              显示已删除
            </label>

            <a-button v-if="hasFilter" type="link" size="small" @click="clearFilters">
              清除筛选
            </a-button>
          </a-space>

          <a-space wrap>
            <a-button :loading="loading" @click="refreshAll">
              <template #icon><ReloadOutlined /></template>
              刷新
            </a-button>
            <a-button :loading="reorderLoading" @click="enterReorderMode">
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
        </div>
      </div>

      <div class="studio-surface p-3">
        <EmptyState
          v-if="!loading && items.length === 0"
          :title="hasFilter ? '没有匹配的歌曲' : '还没有歌曲'"
          :description="hasFilter ? '请调整关键词或筛选条件。' : '点击「新增歌曲」或「导入 Excel」快速开始维护歌单。'"
        >
          <a-space>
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
            onChange: (p: number, ps: number) => { page = p; pageSize = ps; fetchSongs() },
          }"
          :scroll="{ x: 1120 }"
        >
          <template #bodyCell="{ column, record, index }">
            <template v-if="column.key === 'index'">
              <span class="font-mono text-xs studio-text-muted">{{ (page - 1) * pageSize + index + 1 }}</span>
            </template>

            <template v-else-if="column.key === 'title'">
              <span class="font-500" :class="{ 'line-through studio-text-muted': Boolean(record.deletedAt) }">
                {{ record.title }}
              </span>
              <a-tag v-if="record.deletedAt" color="error" class="ml-1.5">已删除</a-tag>
            </template>

            <template v-else-if="column.key === 'genre'">
              <div class="flex flex-wrap gap-1">
                <a-tag v-for="t in songTags(record)" :key="t">{{ t }}</a-tag>
              </div>
            </template>

            <template v-else-if="column.key === 'paid'">
              <a-tag v-if="record.paid" color="gold">{{ record.paid }}</a-tag>
              <a-tag v-else-if="record.sc && record.sc !== '0'" color="gold">{{ record.sc }}SC</a-tag>
              <span v-else class="studio-text-muted">—</span>
            </template>

            <template v-else-if="column.key === 'extra'">
              <div class="text-xs studio-text-secondary space-y-0.5">
                <div v-if="record.video" class="truncate" :title="record.video">{{ record.video }}</div>
                <div v-if="record.remark" class="truncate studio-text-muted" :title="record.remark">{{ record.remark }}</div>
                <span v-if="!record.video && !record.remark" class="studio-text-muted">—</span>
              </div>
            </template>

            <template v-else-if="column.key === 'source'">
              <a-tag>{{ record.source }}</a-tag>
            </template>

            <template v-else-if="column.key === 'updatedAt'">
              <span class="text-xs studio-text-muted">{{ formatDateTime(record.updatedAt) }}</span>
            </template>

            <template v-else-if="column.key === 'actions'">
              <a-space size="small">
                <template v-if="record.deletedAt">
                  <a-button size="small" type="link" class="px-0" @click="handleRestore(record)">
                    恢复
                  </a-button>
                </template>
                <template v-else>
                  <a-button size="small" type="link" class="px-0" @click="openEdit(record)">
                    编辑
                  </a-button>
                  <a-popconfirm
                    :title="`确认删除「${record.title}」？（软删，可恢复）`"
                    ok-text="删除"
                    cancel-text="取消"
                    @confirm="handleDelete(record)"
                  >
                    <a-button size="small" type="link" danger class="px-0">删除</a-button>
                  </a-popconfirm>
                </template>
              </a-space>
            </template>
          </template>
        </a-table>
      </div>
    </template>

    <SongEditorModal
      v-model:open="editorOpen"
      :streamer-id="streamerId"
      :editing-song="editingSong"
      @saved="refreshAll"
    />

    <SimpleImportModal
      v-model:open="importOpen"
      :streamer-id="streamerId"
      @imported="refreshAll"
    />
  </div>
</template>
