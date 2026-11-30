<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { message } from 'antdv-next'
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  CloudUploadOutlined,
  HistoryOutlined,
  OrderedListOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  SettingOutlined,
  SoundOutlined,
  TeamOutlined,
  UnorderedListOutlined,
} from '@antdv-next/icons'
import { ApiError, eden, unwrap } from '../api/client'
import { auth, type StreamerSummary } from '../stores/auth'
import { formatDateTime } from '../utils/format'
import DirtyBadge from '../components/DirtyBadge.vue'
import EmptyState from '../components/EmptyState.vue'
import PublishButton from '../components/PublishButton.vue'

const router = useRouter()
const isAdmin = computed(() => auth.account?.role === 'admin')

const loading = ref(false)
const list = ref<StreamerSummary[]>([])
const keyword = ref('')
const statusFilter = ref<'all' | 'dirty' | 'synced' | 'unpublished'>('all')

const orderModalOpen = ref(false)
const orderDraft = ref<StreamerSummary[]>([])
const savingOrder = ref(false)

const publishAllOpen = ref(false)
const publishAllConfirm = ref('')
const publishingAll = ref(false)
const publishAllResult = ref<{
  results: Array<{ streamerId: string; ok: boolean; publishedRev?: number; error?: string }>
  failed: string[]
} | null>(null)

const stats = computed(() => {
  const totalStreamers = list.value.length
  const totalSongs = list.value.reduce((sum, s) => sum + s.songCount, 0)
  const dirtyCount = list.value.filter((s) => s.dirty).length
  const syncedCount = list.value.filter((s) => !s.dirty && s.publishedRev > 0).length
  return { totalStreamers, totalSongs, dirtyCount, syncedCount }
})

const filteredList = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  return list.value.filter((item) => {
    if (statusFilter.value === 'dirty' && !item.dirty) return false
    if (statusFilter.value === 'synced' && (item.dirty || item.publishedRev === 0)) return false
    if (statusFilter.value === 'unpublished' && item.publishedRev > 0) return false
    if (!kw) return true
    return (
      item.id.toLowerCase().includes(kw)
      || item.title.toLowerCase().includes(kw)
      || item.accountUid.includes(kw)
    )
  })
})

async function fetchStreamers() {
  loading.value = true
  try {
    const data = await unwrap(eden.api.streamers.get())
    list.value = data
    auth.streamers = data.map((s) => ({ id: s.id, title: s.title, dirty: s.dirty }))
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '加载主播列表失败')
  } finally {
    loading.value = false
  }
}

function openOrderModal() {
  orderDraft.value = [...list.value]
  orderModalOpen.value = true
}

function moveOrder(index: number, delta: -1 | 1) {
  const nextIndex = index + delta
  if (nextIndex < 0 || nextIndex >= orderDraft.value.length) return
  const arr = [...orderDraft.value]
  const [item] = arr.splice(index, 1)
  arr.splice(nextIndex, 0, item!)
  orderDraft.value = arr
}

async function handleSaveOrder() {
  savingOrder.value = true
  try {
    await unwrap(
      eden.api.admin.streamers.order.put({
        ids: orderDraft.value.map((s) => s.id),
      }),
    )
    orderModalOpen.value = false
    message.success('首页展示顺序已保存，请点击「发布全部」使线上首页清单生效')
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
      message.error('批量发布失败，请查看主播歌单是否为空')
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
    <!-- 顶部概览指标卡 -->
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
      <div class="studio-surface p-4 flex items-center gap-3.5">
        <div class="w-10 h-10 rounded-xl bg-blue-500/12 text-blue-600 dark:text-blue-400 flex items-center justify-center text-lg shrink-0">
          <TeamOutlined />
        </div>
        <div>
          <div class="text-xs studio-text-secondary">入驻主播</div>
          <div class="text-xl font-700 studio-text leading-snug">{{ stats.totalStreamers }}</div>
        </div>
      </div>

      <div class="studio-surface p-4 flex items-center gap-3.5">
        <div class="w-10 h-10 rounded-xl bg-indigo-500/12 text-indigo-600 dark:text-indigo-400 flex items-center justify-center text-lg shrink-0">
          <SoundOutlined />
        </div>
        <div>
          <div class="text-xs studio-text-secondary">有效歌曲总数</div>
          <div class="text-xl font-700 studio-text leading-snug">{{ stats.totalSongs.toLocaleString() }}</div>
        </div>
      </div>

      <div class="studio-surface p-4 flex items-center gap-3.5">
        <div class="w-10 h-10 rounded-xl bg-amber-500/14 text-amber-600 dark:text-amber-400 flex items-center justify-center text-lg shrink-0">
          <ClockCircleOutlined />
        </div>
        <div>
          <div class="text-xs studio-text-secondary">待发布改动</div>
          <div class="text-xl font-700 studio-text leading-snug">{{ stats.dirtyCount }}</div>
        </div>
      </div>

      <div class="studio-surface p-4 flex items-center gap-3.5">
        <div class="w-10 h-10 rounded-xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 flex items-center justify-center text-lg shrink-0">
          <CheckCircleOutlined />
        </div>
        <div>
          <div class="text-xs studio-text-secondary">已同步线上</div>
          <div class="text-xl font-700 studio-text leading-snug">{{ stats.syncedCount }}</div>
        </div>
      </div>
    </div>

    <!-- 筛选与操作工具栏 -->
    <div class="studio-surface p-3.5 sm:px-4 flex flex-wrap items-center justify-between gap-3">
      <a-space wrap>
        <a-input
          v-model:value="keyword"
          placeholder="搜索主播名 / ID / UID..."
          class="w-56"
          allow-clear
        >
          <template #prefix><SearchOutlined class="studio-text-muted" /></template>
        </a-input>

        <a-segmented
          v-model:value="statusFilter"
          :options="[
            { label: '全部', value: 'all' },
            { label: '待发布', value: 'dirty' },
            { label: '已同步', value: 'synced' },
            { label: '未发布', value: 'unpublished' },
          ]"
        />
      </a-space>

      <a-space wrap>
        <a-button :loading="loading" @click="fetchStreamers">
          <template #icon><ReloadOutlined /></template>
          刷新
        </a-button>

        <template v-if="isAdmin">
          <a-button @click="router.push('/admin/accounts')">
            <template #icon><PlusOutlined /></template>
            新建主播
          </a-button>
          <a-button :disabled="list.length < 2" @click="openOrderModal">
            <template #icon><OrderedListOutlined /></template>
            调整首页顺序
          </a-button>
          <a-button type="primary" :disabled="list.length === 0" @click="openPublishAll">
            <template #icon><CloudUploadOutlined /></template>
            发布全部
          </a-button>
        </template>
      </a-space>
    </div>

    <!-- 主播卡片网格 -->
    <a-spin :spinning="loading">
      <div v-if="!loading && filteredList.length === 0" class="studio-surface">
        <EmptyState
          :title="list.length === 0 ? '还没有主播' : '没有匹配的主播'"
          :description="
            list.length === 0
              ? '前往「账号管理」为核对过身份的主播开通账号与歌单。'
              : '请调整搜索词或状态筛选条件。'
          "
        >
          <a-button
            v-if="list.length === 0 && isAdmin"
            type="primary"
            @click="router.push('/admin/accounts')"
          >
            前往账号管理新建主播
          </a-button>
          <a-button v-else @click="() => { keyword = ''; statusFilter = 'all' }">
            重置筛选
          </a-button>
        </EmptyState>
      </div>

      <div v-else class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        <div
          v-for="item in filteredList"
          :key="item.id"
          class="studio-surface studio-card-hover p-5 flex flex-col justify-between gap-4"
        >
          <div class="space-y-4">
            <div class="flex items-start justify-between gap-2">
              <div class="flex items-center gap-3 min-w-0">
                <div
                  class="w-10 h-10 rounded-xl brand-gradient-badge text-white font-600 text-base flex items-center justify-center shrink-0"
                >
                  {{ (item.title || item.id).slice(0, 1).toUpperCase() }}
                </div>
                <div class="min-w-0">
                  <div class="font-600 text-base studio-text truncate">
                    {{ item.title || item.id }}
                  </div>
                  <div class="text-xs studio-text-muted flex items-center gap-1.5 mt-0.5">
                    <code>{{ item.id }}</code>
                    <span v-if="isAdmin">· UID {{ item.accountUid }}</span>
                    <a-tag
                      v-if="isAdmin && item.accountStatus === 'disabled'"
                      color="error"
                      class="m-0 text-[11px]"
                    >
                      已禁用
                    </a-tag>
                  </div>
                </div>
              </div>

              <DirtyBadge :dirty="item.dirty" :published="item.publishedRev > 0" class="shrink-0" />
            </div>

            <div class="grid grid-cols-2 gap-2.5">
              <div class="studio-subtle rounded-lg px-3 py-2">
                <div class="text-[11px] studio-text-muted">有效歌曲</div>
                <div class="text-base font-600 studio-text mt-0.5">{{ item.songCount }} 首</div>
              </div>
              <div class="studio-subtle rounded-lg px-3 py-2">
                <div class="text-[11px] studio-text-muted">最近发布</div>
                <div class="text-xs font-500 studio-text mt-1 truncate">
                  {{ formatDateTime(item.lastPublishedAt) }}
                </div>
              </div>
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 pt-3 border-t studio-border">
            <a-space size="small" wrap>
              <a-button size="small" @click="router.push(`/streamers/${item.id}/songs`)">
                <template #icon><UnorderedListOutlined /></template>
                歌曲
              </a-button>
              <a-button size="small" @click="router.push(`/streamers/${item.id}/settings`)">
                <template #icon><SettingOutlined /></template>
                配置
              </a-button>
              <a-button size="small" @click="router.push(`/streamers/${item.id}/backups`)">
                <template #icon><HistoryOutlined /></template>
                备份
              </a-button>
            </a-space>

            <PublishButton
              :streamer-id="item.id"
              :dirty="item.dirty"
              :song-count="item.songCount"
              size="small"
              @published="fetchStreamers"
            />
          </div>
        </div>
      </div>
    </a-spin>

    <!-- 管理员：调整首页展示顺序 -->
    <a-modal
      v-model:open="orderModalOpen"
      title="调整首页「入驻主播」展示顺序"
      ok-text="保存顺序"
      cancel-text="取消"
      :confirm-loading="savingOrder"
      @ok="handleSaveOrder"
    >
      <a-alert
        type="info"
        show-icon
        title="保存后会标记全部主播为待发布，请随后点击「发布全部」更新线上 streamers.json。"
        class="mb-3"
      />
      <div class="max-h-380px overflow-y-auto divide-y studio-border border studio-border rounded-lg">
        <div
          v-for="(item, index) in orderDraft"
          :key="item.id"
          class="px-3 py-2 flex items-center justify-between gap-2"
        >
          <div class="flex items-center gap-2 min-w-0">
            <span class="text-xs studio-text-muted w-6">{{ index + 1 }}.</span>
            <span class="font-500 studio-text truncate">{{ item.title || item.id }}</span>
            <code class="text-xs">{{ item.id }}</code>
          </div>
          <a-space size="small">
            <a-button
              size="small"
              :disabled="index === 0"
              aria-label="上移"
              @click="moveOrder(index, -1)"
            >
              <template #icon><ArrowUpOutlined /></template>
            </a-button>
            <a-button
              size="small"
              :disabled="index === orderDraft.length - 1"
              aria-label="下移"
              @click="moveOrder(index, 1)"
            >
              <template #icon><ArrowDownOutlined /></template>
            </a-button>
          </a-space>
        </div>
      </div>
    </a-modal>

    <!-- 管理员：发布全部二次确认 -->
    <a-modal
      v-model:open="publishAllOpen"
      title="确认发布全部主播"
      ok-text="执行批量发布"
      cancel-text="关闭"
      :confirm-loading="publishingAll"
      :ok-button-props="{ disabled: publishAllConfirm.trim() !== '发布全部' }"
      @ok="handlePublishAll"
    >
      <div class="space-y-3 py-1">
        <a-alert
          type="warning"
          show-icon
          title="批量发布将按首页展示顺序依次发布全部主播（空歌单主播会被跳过并汇总在失败列表）。"
        />
        <div>
          <p class="text-sm studio-text mb-1.5">请输入 <code>发布全部</code> 以确认：</p>
          <a-input v-model:value="publishAllConfirm" placeholder="输入 发布全部" />
        </div>

        <div
          v-if="publishAllResult"
          class="studio-subtle rounded-lg p-3 text-sm space-y-1 max-h-220px overflow-y-auto"
        >
          <div
            v-for="r in publishAllResult.results"
            :key="r.streamerId"
            class="flex items-center justify-between"
          >
            <code>{{ r.streamerId }}</code>
            <a-tag v-if="r.ok" color="success">成功 (rev {{ r.publishedRev }})</a-tag>
            <a-tag v-else color="error">失败 ({{ r.error }})</a-tag>
          </div>
        </div>
      </div>
    </a-modal>
  </div>
</template>
