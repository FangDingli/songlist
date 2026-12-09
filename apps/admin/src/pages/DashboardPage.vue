<script setup lang="ts">
import {
  AppstoreOutlined,
  ArrowDownOutlined,
  ArrowUpOutlined,
  CloudUploadOutlined,
  CustomerServiceOutlined,
  HistoryOutlined,
  HolderOutlined,
  OrderedListOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  SettingOutlined,
  UnorderedListOutlined,
  VerticalAlignTopOutlined
} from '@antdv-next/icons'
import { App, type SegmentedProps, type TableColumnsType } from 'antdv-next'
import { computed, h, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ApiError, eden, unwrap } from '../api/client'
import DirtyBadge from '../components/DirtyBadge.vue'
import EmptyState from '../components/EmptyState.vue'
import PublishButton from '../components/PublishButton.vue'
import RelativeTime from '../components/RelativeTime.vue'
import StreamerAvatar from '../components/StreamerAvatar.vue'
import { auth, type StreamerSummary } from '../stores/auth'
import { toStreamerAccent } from '../utils/color'
import { formatNumber, greeting } from '../utils/format'

type StatusFilter = 'all' | 'dirty' | 'synced' | 'unpublished'
type ViewMode = 'grid' | 'table'

const { message } = App.useApp()
const router = useRouter()
const isAdmin = computed(() => auth.account?.role === 'admin')

const loading = ref(false)
const list = ref<StreamerSummary[]>([])
const keyword = ref('')
const statusFilter = ref<StatusFilter>('all')
const viewMode = ref<ViewMode>('grid')

const orderModalOpen = ref(false)
const orderDraft = ref<StreamerSummary[]>([])
const savingOrder = ref(false)
const draggingIdx = ref<number | null>(null)
const dragOverIdx = ref<number | null>(null)

const publishAllOpen = ref(false)
const publishAllConfirm = ref('')
const publishingAll = ref(false)
const publishAllResult = ref<{
  results: Array<{ streamerId: string; ok: boolean; publishedRev?: number; error?: string }>
  failed: string[]
} | null>(null)

const greetingText = computed(() => greeting())

const stats = computed(() => {
  const totalStreamers = list.value.length
  const totalSongs = list.value.reduce((sum, s) => sum + s.songCount, 0)
  const dirtyCount = list.value.filter(s => s.dirty).length
  const syncedCount = list.value.filter(s => !s.dirty && s.publishedRev > 0).length
  const unpublishedCount = list.value.filter(s => !s.dirty && s.publishedRev === 0).length
  const avgSongs = totalStreamers > 0 ? Math.round(totalSongs / totalStreamers) : 0
  return { totalStreamers, totalSongs, dirtyCount, syncedCount, unpublishedCount, avgSongs }
})

const healthPct = computed(() => {
  const total = stats.value.totalStreamers
  if (total === 0) return { synced: 0, dirty: 0, unpublished: 0 }
  return {
    synced: (stats.value.syncedCount / total) * 100,
    dirty: (stats.value.dirtyCount / total) * 100,
    unpublished: (stats.value.unpublishedCount / total) * 100
  }
})

const statusSegmentedOptions = computed<SegmentedProps['options']>(() => [
  { value: 'all', label: `全部 (${stats.value.totalStreamers})` },
  { value: 'dirty', label: `待发布 (${stats.value.dirtyCount})` },
  { value: 'synced', label: `已同步 (${stats.value.syncedCount})` },
  { value: 'unpublished', label: `未发布 (${stats.value.unpublishedCount})` }
])

const viewModeOptions: SegmentedProps['options'] = [
  { value: 'grid', label: '卡片', icon: h(AppstoreOutlined) },
  { value: 'table', label: '表格', icon: h(UnorderedListOutlined) }
]

const tableColumns: TableColumnsType<StreamerSummary> = [
  { title: '#', key: 'index', width: 52 },
  { title: '主播', key: 'streamer', width: 280 },
  { title: '主题色', key: 'theme', width: 120 },
  { title: '有效曲目', key: 'songCount', width: 108, align: 'right' },
  { title: '发布状态', key: 'status', width: 168 },
  { title: '最近发布', key: 'lastPublishedAt', width: 140 },
  { title: '操作', key: 'actions', width: 260, fixed: 'end' }
]

const filteredList = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  return list.value.filter(item => {
    if (statusFilter.value === 'dirty' && !item.dirty) return false
    if (statusFilter.value === 'synced' && (item.dirty || item.publishedRev === 0)) return false
    if (statusFilter.value === 'unpublished' && item.publishedRev > 0) return false
    if (!kw) return true
    return (
      item.id.toLowerCase().includes(kw) ||
      item.title.toLowerCase().includes(kw) ||
      (item.subtitle ?? '').toLowerCase().includes(kw) ||
      item.accountUid.includes(kw)
    )
  })
})

function handleStatusFilterChange(val: string | number) {
  if (val === 'all' || val === 'dirty' || val === 'synced' || val === 'unpublished') {
    statusFilter.value = val
  }
}

function handleViewModeChange(val: string | number) {
  if (val === 'grid' || val === 'table') {
    viewMode.value = val
  }
}

async function fetchStreamers() {
  loading.value = true
  try {
    const data = await unwrap(eden.api.streamers.get())
    list.value = data
    auth.streamers = data.map(s => ({ id: s.id, title: s.title, dirty: s.dirty }))
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '加载主播列表失败')
  } finally {
    loading.value = false
  }
}

function openOrderModal() {
  orderDraft.value = [...list.value]
  draggingIdx.value = null
  dragOverIdx.value = null
  orderModalOpen.value = true
}

function moveOrder(index: number, targetIndex: number) {
  if (targetIndex < 0 || targetIndex >= orderDraft.value.length || index === targetIndex) return
  const arr = [...orderDraft.value]
  const [item] = arr.splice(index, 1)
  arr.splice(targetIndex, 0, item!)
  orderDraft.value = arr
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
    moveOrder(draggingIdx.value, idx)
  }
  draggingIdx.value = null
  dragOverIdx.value = null
}

function onDragEnd() {
  draggingIdx.value = null
  dragOverIdx.value = null
}

async function handleSaveOrder() {
  savingOrder.value = true
  try {
    await unwrap(
      eden.api.admin.streamers.order.put({
        ids: orderDraft.value.map(s => s.id)
      })
    )
    orderModalOpen.value = false
    message.success('首页展示顺序已保存，请点击「发布全部」使线上清单生效')
    await fetchStreamers()
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '保存排序失败')
  } finally {
    savingOrder.value = false
  }
}

function openPublishAll() {
  publishAllConfirm.value = ''
  publishAllResult.value = null
  publishAllOpen.value = true
}

async function handlePublishAll() {
  if (publishAllConfirm.value.trim() !== '发布全部') {
    message.warning('请输入「发布全部」以确认')
    return
  }
  publishingAll.value = true
  try {
    const res = await eden.api.publish.post({})
    if (res.error && Number(res.error.status) !== 207) {
      message.error('批量发布失败，请检查主播歌单是否为空')
      return
    }
    const payload = (res.data ?? res.error?.value) as {
      results: Array<{ streamerId: string; ok: boolean; publishedRev?: number; error?: string }>
      failed: string[]
    } | null
    if (payload && Array.isArray(payload.results)) {
      publishAllResult.value = payload
      const okCount = payload.results.length - payload.failed.length
      if (payload.failed.length === 0) {
        message.success(`全部 ${okCount} 位主播发布成功`)
      } else {
        message.warning(`发布完成：成功 ${okCount} 位，失败 ${payload.failed.length} 位`)
      }
      await fetchStreamers()
    }
  } catch {
    message.error('网络异常，请重试')
  } finally {
    publishingAll.value = false
  }
}

onMounted(() => {
  fetchStreamers()
})
</script>

<template>
  <div class="space-y-5">
    <!-- 页面标题与主操作行（单页面仅保留一个 primary 主按钮） -->
    <div class="flex flex-wrap items-end justify-between gap-4">
      <div>
        <div class="console-eyebrow">{{ greetingText }} · WORKBENCH</div>
        <h1 class="text-xl font-600 a-color-text mt-1 mb-0">主播总览</h1>
        <p class="text-xs a-color-text-secondary mt-1 mb-0">集中查看全部入驻主播的曲库规模、展示顺序与静态发布状态。</p>
      </div>

      <ASpace wrap :size="8">
        <AButton :loading="loading" @click="fetchStreamers">
          <template #icon><ReloadOutlined /></template>
          刷新
        </AButton>

        <template v-if="isAdmin">
          <AButton @click="router.push('/admin/accounts')">
            <template #icon><PlusOutlined /></template>
            新建主播
          </AButton>
          <AButton :disabled="list.length < 2" @click="openOrderModal">
            <template #icon><OrderedListOutlined /></template>
            调整首页顺序
          </AButton>
          <AButton type="primary" :disabled="list.length === 0" @click="openPublishAll">
            <template #icon><CloudUploadOutlined /></template>
            发布全部
            <span v-if="stats.dirtyCount > 0" class="ml-1 font-mono text-xs opacity-90">({{ stats.dirtyCount }})</span>
          </AButton>
        </template>
      </ASpace>
    </div>

    <!-- 一体化四栏指标带（清晰 1px 隔断，替代松散卡片堆砌） -->
    <section
      class="console-panel overflow-hidden grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x a-border-border-secondary"
    >
      <div class="p-4 flex flex-col justify-between gap-2.5">
        <div class="flex items-center justify-between text-xs a-color-text-secondary">
          <span>入驻主播</span>
          <span class="font-mono text-[11px] a-color-text-tertiary">TOTAL</span>
        </div>
        <div>
          <div class="text-2xl font-600 a-color-text tabular-nums leading-tight">
            {{ stats.totalStreamers }}
          </div>
          <div
            v-if="stats.totalStreamers > 0"
            class="h-1 w-full rounded-[2px] overflow-hidden flex mt-2.5 a-bg-fill-secondary"
          >
            <div
              v-if="healthPct.synced > 0"
              class="h-full a-bg-success transition-all duration-200"
              :style="{ width: `${healthPct.synced}%` }"
              :title="`已同步 ${stats.syncedCount} 位`"
            />
            <div
              v-if="healthPct.dirty > 0"
              class="h-full a-bg-warning transition-all duration-200"
              :style="{ width: `${healthPct.dirty}%` }"
              :title="`待发布 ${stats.dirtyCount} 位`"
            />
            <div
              v-if="healthPct.unpublished > 0"
              class="h-full a-bg-fill transition-all duration-200"
              :style="{ width: `${healthPct.unpublished}%` }"
              :title="`未发布 ${stats.unpublishedCount} 位`"
            />
          </div>
        </div>
      </div>

      <div class="p-4 flex flex-col justify-between gap-2.5 border-l lg:border-l-0 a-border-border-secondary">
        <div class="flex items-center justify-between text-xs a-color-text-secondary">
          <span>全站有效曲目</span>
          <span class="font-mono text-[11px] a-color-text-tertiary">SONGS</span>
        </div>
        <div>
          <div class="text-2xl font-600 a-color-text tabular-nums leading-tight">
            {{ formatNumber(stats.totalSongs) }}
          </div>
          <div class="text-xs a-color-text-tertiary mt-1.5 tabular-nums">
            人均约 {{ formatNumber(stats.avgSongs) }} 首
          </div>
        </div>
      </div>

      <div
        role="button"
        tabindex="0"
        class="p-4 flex flex-col justify-between gap-2.5 text-left cursor-pointer transition-colors hover:a-bg-fill-quaternary"
        :class="statusFilter === 'synced' ? 'a-bg-success-bg' : ''"
        @click="statusFilter = statusFilter === 'synced' ? 'all' : 'synced'"
        @keydown.enter.prevent="statusFilter = statusFilter === 'synced' ? 'all' : 'synced'"
      >
        <div class="flex items-center justify-between w-full text-xs a-color-text-secondary">
          <span>已同步线上</span>
          <span class="text-[11px] a-color-text-tertiary">点击筛选</span>
        </div>
        <div>
          <div class="text-2xl font-600 a-color-success tabular-nums leading-tight">
            {{ stats.syncedCount }}
          </div>
          <div class="text-xs a-color-text-tertiary mt-1.5 tabular-nums">
            占比 {{ stats.totalStreamers > 0 ? Math.round(healthPct.synced) : 0 }}%
          </div>
        </div>
      </div>

      <div
        role="button"
        tabindex="0"
        class="p-4 flex flex-col justify-between gap-2.5 text-left cursor-pointer transition-colors border-l lg:border-l-0 a-border-border-secondary hover:a-bg-fill-quaternary"
        :class="statusFilter === 'dirty' ? 'a-bg-warning-bg' : ''"
        @click="statusFilter = statusFilter === 'dirty' ? 'all' : 'dirty'"
        @keydown.enter.prevent="statusFilter = statusFilter === 'dirty' ? 'all' : 'dirty'"
      >
        <div class="flex items-center justify-between w-full text-xs a-color-text-secondary">
          <span>待发布改动</span>
          <span class="text-[11px] a-color-text-tertiary">点击筛选</span>
        </div>
        <div>
          <div
            class="text-2xl font-600 tabular-nums leading-tight"
            :class="stats.dirtyCount > 0 ? 'a-color-warning' : 'a-color-text-tertiary'"
          >
            {{ stats.dirtyCount }}
          </div>
          <div class="text-xs a-color-text-tertiary mt-1.5">
            {{ stats.dirtyCount > 0 ? '存在未发布变更' : '线上均已最新' }}
          </div>
        </div>
      </div>
    </section>

    <!-- 检索、状态分段筛选与视图切换条 -->
    <div class="console-panel px-4 py-3 flex flex-wrap items-center justify-between gap-3">
      <div class="flex flex-wrap items-center gap-3 flex-1 min-w-0">
        <AInput v-model:value="keyword" placeholder="搜索主播名、ID 或 UID" class="w-full sm:w-64">
          <template #prefix><SearchOutlined class="a-color-text-tertiary" /></template>
        </AInput>

        <ASegmented :value="statusFilter" :options="statusSegmentedOptions" @change="handleStatusFilterChange" />
      </div>

      <div class="flex items-center gap-3 shrink-0">
        <span class="text-xs a-color-text-tertiary tabular-nums hidden md:inline">
          显示 {{ filteredList.length }} / {{ list.length }}
        </span>
        <ASegmented :value="viewMode" :options="viewModeOptions" @change="handleViewModeChange" />
      </div>
    </div>

    <!-- 主播展示区域 -->
    <ASpin :spinning="loading">
      <div v-if="!loading && filteredList.length === 0" class="console-panel">
        <EmptyState
          :title="list.length === 0 ? '还没有入驻主播' : '没有匹配的主播'"
          :description="
            list.length === 0
              ? '前往「账号管理」核对主播身份与 UID 后即可开通账号与空歌单。'
              : '试试清空搜索关键词或切换发布状态筛选。'
          "
        >
          <AButton v-if="list.length === 0 && isAdmin" type="primary" @click="router.push('/admin/accounts')">
            前往账号管理新建主播
          </AButton>
          <AButton
            v-else
            @click="
              () => {
                keyword = ''
                statusFilter = 'all'
              }
            "
          >
            重置筛选
          </AButton>
        </EmptyState>
      </div>

      <!-- 卡片视图（顶部 3px 主播主题色细条，扁平 1px 边界，严禁 hover 上移与花哨渐变封面） -->
      <div v-else-if="viewMode === 'grid'" class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        <article
          v-for="(item, idx) in filteredList"
          :key="item.id"
          class="console-panel-interactive overflow-hidden flex flex-col justify-between"
          :style="{ borderTopWidth: '3px', borderTopColor: toStreamerAccent(item.theme) }"
        >
          <div class="p-4 flex-1 cursor-pointer" @click="router.push(`/streamers/${item.id}/songs`)">
            <!-- 头部：头像 + 标题 + 状态 -->
            <div class="flex items-start justify-between gap-3">
              <div class="flex items-center gap-3 min-w-0">
                <StreamerAvatar
                  :uid="item.accountUid"
                  :avatar="item.avatar"
                  :avatarManual="item.avatarManual"
                  :title="item.title || item.id"
                  :theme="item.theme"
                  :size="42"
                />
                <div class="min-w-0">
                  <div class="flex items-center gap-1.5 min-w-0">
                    <span class="font-mono text-[11px] a-color-text-tertiary tabular-nums shrink-0">
                      {{ String(idx + 1).padStart(2, '0') }}
                    </span>
                    <h3 class="text-[15px] font-600 a-color-text m-0 truncate">
                      {{ item.title || item.id }}
                    </h3>
                  </div>
                  <div class="flex items-center gap-2 mt-1 flex-wrap text-xs a-color-text-tertiary">
                    <code>/{{ item.id }}</code>
                    <span v-if="isAdmin" class="font-mono text-[11px] tabular-nums">UID {{ item.accountUid }}</span>
                  </div>
                </div>
              </div>

              <div class="flex flex-col items-end gap-1 shrink-0">
                <DirtyBadge
                  :dirty="item.dirty"
                  :published="item.publishedRev > 0"
                  :dataRev="item.dataRev"
                  :publishedRev="item.publishedRev"
                />
                <ATag v-if="isAdmin && item.accountStatus === 'disabled'" color="error" class="m-0! text-[11px]!">
                  账号已禁用
                </ATag>
              </div>
            </div>

            <!-- 副标题 -->
            <p
              class="text-xs mt-3 mb-0 truncate"
              :class="item.subtitle ? 'a-color-text-secondary' : 'a-color-text-tertiary'"
              :title="item.subtitle ?? ''"
            >
              {{ item.subtitle || '未设置副标题' }}
            </p>

            <!-- 三格数据摘要行 -->
            <div class="mt-3.5 pt-3 border-t a-border-border-secondary grid grid-cols-3 gap-2 text-xs">
              <div>
                <div class="text-[11px] a-color-text-tertiary">有效曲目</div>
                <div class="font-600 a-color-text tabular-nums mt-0.5">{{ formatNumber(item.songCount) }} 首</div>
              </div>
              <div>
                <div class="text-[11px] a-color-text-tertiary">主题色</div>
                <div class="flex items-center gap-1.5 mt-0.5">
                  <span
                    class="w-2.5 h-2.5 rounded-[2px] border a-border-border-secondary shrink-0"
                    :style="{ backgroundColor: toStreamerAccent(item.theme) }"
                  />
                  <span class="font-mono text-[11px] a-color-text-secondary uppercase truncate">
                    {{ item.theme || '#1677FF' }}
                  </span>
                </div>
              </div>
              <div class="text-right">
                <div class="text-[11px] a-color-text-tertiary">最近发布</div>
                <div class="text-[11px] a-color-text-secondary mt-0.5 truncate">
                  <RelativeTime :datetime="item.lastPublishedAt" fallback="从未发布" />
                </div>
              </div>
            </div>
          </div>

          <!-- 底部操作带 -->
          <div
            class="px-3 py-2 a-bg-fill-quaternary border-t a-border-border-secondary flex items-center justify-between gap-2"
          >
            <div class="flex items-center gap-0.5">
              <AButton size="small" type="text" @click="router.push(`/streamers/${item.id}/songs`)">
                <template #icon><CustomerServiceOutlined /></template>
                歌曲
              </AButton>
              <AButton size="small" type="text" @click="router.push(`/streamers/${item.id}/settings`)">
                <template #icon><SettingOutlined /></template>
                配置
              </AButton>
              <AButton size="small" type="text" @click="router.push(`/streamers/${item.id}/backups`)">
                <template #icon><HistoryOutlined /></template>
                备份
              </AButton>
            </div>

            <ATooltip :title="item.accountStatus === 'disabled' ? '账号已禁用，请先在账号管理中启用后再发布' : ''">
              <PublishButton
                :streamerId="item.id"
                :dirty="item.dirty"
                :songCount="item.songCount"
                :disabled="item.accountStatus === 'disabled'"
                size="small"
                @published="fetchStreamers"
              />
            </ATooltip>
          </div>
        </article>
      </div>

      <!-- 表格视图（原生 Antdv-Next Table，适合 20+ 主播高效巡检） -->
      <div v-else class="console-panel overflow-hidden">
        <ATable
          :columns="tableColumns"
          :dataSource="filteredList"
          rowKey="id"
          size="middle"
          :pagination="false"
          :scroll="{ x: 1128 }"
        >
          <template #bodyCell="{ column, record, index }">
            <template v-if="column.key === 'index'">
              <span class="font-mono text-xs a-color-text-tertiary tabular-nums">
                {{ String(index + 1).padStart(2, '0') }}
              </span>
            </template>

            <template v-else-if="column.key === 'streamer'">
              <div
                class="flex items-center gap-2.5 min-w-0 cursor-pointer"
                @click="router.push(`/streamers/${record.id}/songs`)"
              >
                <StreamerAvatar
                  :uid="record.accountUid"
                  :avatar="record.avatar"
                  :avatarManual="record.avatarManual"
                  :title="record.title || record.id"
                  :theme="record.theme"
                  :size="34"
                />
                <div class="min-w-0">
                  <div class="flex items-center gap-1.5 flex-wrap">
                    <span class="font-600 text-sm a-color-text hover:a-color-primary truncate">
                      {{ record.title || record.id }}
                    </span>
                    <code>/{{ record.id }}</code>
                    <ATag v-if="isAdmin && record.accountStatus === 'disabled'" color="error" class="m-0! text-[11px]!">
                      已禁用
                    </ATag>
                  </div>
                  <div class="text-xs a-color-text-tertiary font-mono tabular-nums mt-0.5">
                    UID {{ record.accountUid }}
                  </div>
                </div>
              </div>
            </template>

            <template v-else-if="column.key === 'theme'">
              <div class="inline-flex items-center gap-1.5">
                <span
                  class="w-3 h-3 rounded-[2px] border a-border-border-secondary shrink-0"
                  :style="{ backgroundColor: toStreamerAccent(record.theme) }"
                />
                <span class="font-mono text-xs a-color-text-secondary uppercase">
                  {{ record.theme || '#1677FF' }}
                </span>
              </div>
            </template>

            <template v-else-if="column.key === 'songCount'">
              <span class="font-600 tabular-nums a-color-text">{{ formatNumber(record.songCount) }}</span>
            </template>

            <template v-else-if="column.key === 'status'">
              <div class="flex items-center gap-2">
                <DirtyBadge
                  :dirty="record.dirty"
                  :published="record.publishedRev > 0"
                  :dataRev="record.dataRev"
                  :publishedRev="record.publishedRev"
                />
                <span class="font-mono text-[11px] a-color-text-tertiary tabular-nums">
                  r{{ record.publishedRev }}/{{ record.dataRev }}
                </span>
              </div>
            </template>

            <template v-else-if="column.key === 'lastPublishedAt'">
              <span class="text-xs a-color-text-secondary">
                <RelativeTime :datetime="record.lastPublishedAt" fallback="从未发布" />
              </span>
            </template>

            <template v-else-if="column.key === 'actions'">
              <ASpace :size="4">
                <AButton size="small" type="text" @click="router.push(`/streamers/${record.id}/songs`)">歌曲</AButton>
                <AButton size="small" type="text" @click="router.push(`/streamers/${record.id}/settings`)">
                  配置
                </AButton>
                <AButton size="small" type="text" @click="router.push(`/streamers/${record.id}/backups`)">备份</AButton>
                <ATooltip
                  :title="record.accountStatus === 'disabled' ? '账号已禁用，请先在账号管理中启用后再发布' : ''"
                >
                  <PublishButton
                    :streamerId="record.id"
                    :dirty="record.dirty"
                    :songCount="record.songCount"
                    :disabled="record.accountStatus === 'disabled'"
                    size="small"
                    @published="fetchStreamers"
                  />
                </ATooltip>
              </ASpace>
            </template>
          </template>
        </ATable>
      </div>
    </ASpin>

    <!-- 调整首页展示顺序弹窗 -->
    <AModal
      v-model:open="orderModalOpen"
      title="调整首页「入驻主播」展示顺序"
      okText="保存顺序"
      cancelText="取消"
      :confirmLoading="savingOrder"
      :width="520"
      @ok="handleSaveOrder"
    >
      <div class="space-y-3 pt-2">
        <AAlert
          type="info"
          showIcon
          title="支持拖拽行排序或点击右侧按钮微调。保存后会标记全部主播待发布，请随后执行「发布全部」。"
        />

        <div class="max-h-420px overflow-y-auto rounded-[6px] border a-border-border-secondary divide-y">
          <div
            v-for="(item, index) in orderDraft"
            :key="item.id"
            draggable="true"
            class="px-3 py-2 a-bg-container flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing select-none transition-colors"
            :class="[
              draggingIdx === index ? 'opacity-45' : '',
              dragOverIdx === index && draggingIdx !== index ? 'a-bg-primary-bg' : 'hover:a-bg-fill-quaternary'
            ]"
            @dragstart="onDragStart(index)"
            @dragover="onDragOver($event, index)"
            @drop="onDrop(index)"
            @dragend="onDragEnd"
          >
            <div class="flex items-center gap-2.5 min-w-0">
              <HolderOutlined class="a-color-text-tertiary shrink-0" />
              <span class="text-xs font-mono a-color-text-tertiary tabular-nums w-5 text-right shrink-0">
                {{ index + 1 }}
              </span>
              <StreamerAvatar
                :uid="item.accountUid"
                :avatar="item.avatar"
                :avatarManual="item.avatarManual"
                :title="item.title || item.id"
                :theme="item.theme"
                :size="26"
              />
              <span class="font-600 text-sm a-color-text truncate">{{ item.title || item.id }}</span>
              <code class="shrink-0">{{ item.id }}</code>
            </div>

            <div class="flex items-center gap-0.5 shrink-0">
              <ATooltip title="置顶">
                <AButton size="small" type="text" :disabled="index === 0" @click="moveOrder(index, 0)">
                  <template #icon><VerticalAlignTopOutlined /></template>
                </AButton>
              </ATooltip>
              <ATooltip title="上移">
                <AButton size="small" type="text" :disabled="index === 0" @click="moveOrder(index, index - 1)">
                  <template #icon><ArrowUpOutlined /></template>
                </AButton>
              </ATooltip>
              <ATooltip title="下移">
                <AButton
                  size="small"
                  type="text"
                  :disabled="index === orderDraft.length - 1"
                  @click="moveOrder(index, index + 1)"
                >
                  <template #icon><ArrowDownOutlined /></template>
                </AButton>
              </ATooltip>
            </div>
          </div>
        </div>
      </div>
    </AModal>

    <!-- 发布全部二次确认弹窗 -->
    <AModal
      v-model:open="publishAllOpen"
      title="批量发布全部主播"
      okText="执行批量发布"
      cancelText="关闭"
      :confirmLoading="publishingAll"
      :okButtonProps="{ disabled: publishAllConfirm.trim() !== '发布全部' }"
      :width="480"
      @ok="handlePublishAll"
    >
      <div class="space-y-4 pt-2">
        <AAlert
          type="warning"
          showIcon
          title="将按首页展示顺序依次发布全部正常状态的主播（已禁用账号会自动跳过；空歌单主播会在下方汇总失败原因）。"
        />

        <div>
          <p class="text-xs a-color-text mb-1.5">
            请输入
            <code>发布全部</code>
            以确认本次批量发布：
          </p>
          <AInput v-model:value="publishAllConfirm" placeholder="输入 发布全部" />
        </div>

        <div
          v-if="publishAllResult"
          class="rounded-[6px] border a-border-border-secondary divide-y max-h-240px overflow-y-auto text-xs"
        >
          <div
            v-for="r in publishAllResult.results"
            :key="r.streamerId"
            class="flex items-center justify-between gap-2 px-3 py-2 a-bg-container"
          >
            <code>{{ r.streamerId }}</code>
            <ATag v-if="r.ok" color="success" class="m-0! tabular-nums">成功 · rev {{ r.publishedRev }}</ATag>
            <ATag v-else color="error" class="m-0! max-w-280px truncate">失败 · {{ r.error }}</ATag>
          </div>
        </div>
      </div>
    </AModal>
  </div>
</template>
