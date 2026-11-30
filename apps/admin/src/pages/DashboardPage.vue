<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { message } from 'antdv-next'
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  CloudUploadOutlined,
  HistoryOutlined,
  OrderedListOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  SettingOutlined,
  UnorderedListOutlined,
} from '@antdv-next/icons'
import { ApiError, eden, unwrap } from '../api/client'
import { auth, type StreamerSummary } from '../stores/auth'
import { formatDateTime } from '../utils/format'
import DirtyBadge from '../components/DirtyBadge.vue'
import EmptyState from '../components/EmptyState.vue'
import PublishButton from '../components/PublishButton.vue'
import StreamerAvatar from '../components/StreamerAvatar.vue'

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
  const unpublishedCount = list.value.filter((s) => !s.dirty && s.publishedRev === 0).length
  return { totalStreamers, totalSongs, dirtyCount, syncedCount, unpublishedCount }
})

const healthPct = computed(() => {
  const total = stats.value.totalStreamers
  if (total === 0) return { synced: 0, dirty: 0, unpublished: 0 }
  return {
    synced: (stats.value.syncedCount / total) * 100,
    dirty: (stats.value.dirtyCount / total) * 100,
    unpublished: (stats.value.unpublishedCount / total) * 100,
  }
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
  <div class="space-y-4">
    <!-- 顶部概览与发布健康度面板 -->
    <div class="studio-surface overflow-hidden">
      <div class="p-4 sm:px-5 flex flex-wrap items-center justify-between gap-4">
        <div class="flex flex-wrap items-center gap-x-6 gap-y-2">
          <div>
            <div class="text-xs studio-text-muted">入驻主播</div>
            <div class="text-xl font-600 studio-text tabular-nums leading-tight mt-0.5">
              {{ stats.totalStreamers }}
            </div>
          </div>
          <div class="hidden sm:block w-px h-7 bg-[var(--s-border)]" />
          <div>
            <div class="text-xs studio-text-muted">有效曲目总数</div>
            <div class="text-xl font-600 studio-text tabular-nums leading-tight mt-0.5">
              {{ stats.totalSongs.toLocaleString() }}
            </div>
          </div>
          <div class="hidden sm:block w-px h-7 bg-[var(--s-border)]" />
          <div>
            <div class="text-xs studio-text-muted">已同步线上</div>
            <div class="text-xl font-600 text-[#52C41A] tabular-nums leading-tight mt-0.5">
              {{ stats.syncedCount }}
            </div>
          </div>
          <div class="hidden sm:block w-px h-7 bg-[var(--s-border)]" />
          <div>
            <div class="text-xs studio-text-muted">待发布改动</div>
            <div
              class="text-xl font-600 tabular-nums leading-tight mt-0.5"
              :class="stats.dirtyCount > 0 ? 'text-[#FAAD14]' : 'studio-text-muted'"
            >
              {{ stats.dirtyCount }}
            </div>
          </div>
        </div>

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

      <!-- 同步状态比例细条 -->
      <div v-if="stats.totalStreamers > 0" class="h-1 w-full flex bg-[var(--s-border)]">
        <div
          v-if="healthPct.synced > 0"
          class="h-full bg-[#52C41A] transition-all duration-300"
          :style="{ width: `${healthPct.synced}%` }"
          :title="`已同步 ${stats.syncedCount} 位`"
        />
        <div
          v-if="healthPct.dirty > 0"
          class="h-full bg-[#FAAD14] transition-all duration-300"
          :style="{ width: `${healthPct.dirty}%` }"
          :title="`待发布 ${stats.dirtyCount} 位`"
        />
        <div
          v-if="healthPct.unpublished > 0"
          class="h-full bg-[#BFBFBF] transition-all duration-300"
          :style="{ width: `${healthPct.unpublished}%` }"
          :title="`未发布 ${stats.unpublishedCount} 位`"
        />
      </div>

      <!-- 搜索与筛选行 -->
      <div class="px-4 sm:px-5 py-3 studio-subtle border-t studio-border flex flex-wrap items-center justify-between gap-3">
        <a-space wrap>
          <a-input
            v-model:value="keyword"
            placeholder="搜索主播名 / ID / UID..."
            class="w-60"
            allow-clear
          >
            <template #prefix><SearchOutlined class="studio-text-muted" /></template>
          </a-input>

          <a-segmented
            v-model:value="statusFilter"
            :options="[
              { label: `全部 (${stats.totalStreamers})`, value: 'all' },
              { label: `待发布 (${stats.dirtyCount})`, value: 'dirty' },
              { label: `已同步 (${stats.syncedCount})`, value: 'synced' },
              { label: `未发布 (${stats.unpublishedCount})`, value: 'unpublished' },
            ]"
          />
        </a-space>

        <span class="text-xs studio-text-muted tabular-nums">
          显示 {{ filteredList.length }} / {{ list.length }} 位主播
        </span>
      </div>
    </div>

    <!-- 主播卡片网格：以每位主播的真实头像与主题色形成鲜活辨识度 -->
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
          class="studio-surface studio-card-interactive overflow-hidden flex flex-col justify-between"
        >
          <!-- 主播专属主题色顶条 -->
          <div class="h-1 w-full" :style="{ backgroundColor: item.theme || '#1677FF' }" />

          <div class="p-4 space-y-3.5 flex-1">
            <div class="flex items-start justify-between gap-2.5">
              <div class="flex items-center gap-3 min-w-0">
                <StreamerAvatar
                  :uid="item.accountUid"
                  :avatar="item.avatar"
                  :avatar-manual="item.avatarManual"
                  :title="item.title || item.id"
                  :theme="item.theme"
                  :size="42"
                />
                <div class="min-w-0">
                  <div class="font-600 text-sm studio-text truncate">
                    {{ item.title || item.id }}
                  </div>
                  <div class="text-xs studio-text-muted flex items-center gap-1.5 mt-0.5 flex-wrap">
                    <code class="text-[11px]">{{ item.id }}</code>
                    <span v-if="isAdmin" class="tabular-nums">UID {{ item.accountUid }}</span>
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

            <p
              v-if="item.subtitle"
              class="text-xs studio-text-secondary m-0 truncate"
              :title="item.subtitle"
            >
              {{ item.subtitle }}
            </p>

            <div class="grid grid-cols-3 gap-2 pt-2 border-t studio-border text-xs">
              <div>
                <div class="studio-text-muted text-[11px]">有效歌曲</div>
                <div class="font-600 studio-text tabular-nums mt-0.5">{{ item.songCount }} 首</div>
              </div>
              <div>
                <div class="studio-text-muted text-[11px]">主题色</div>
                <div class="flex items-center gap-1.5 mt-0.5">
                  <span
                    class="w-2.5 h-2.5 rounded-full inline-block border studio-border shrink-0"
                    :style="{ backgroundColor: item.theme || '#1677FF' }"
                  />
                  <span class="font-mono text-[11px] studio-text truncate">
                    {{ item.theme || '#1677FF' }}
                  </span>
                </div>
              </div>
              <div>
                <div class="studio-text-muted text-[11px]">最近发布</div>
                <div class="studio-text tabular-nums mt-0.5 truncate" :title="formatDateTime(item.lastPublishedAt)">
                  {{ item.lastPublishedAt ? formatDateTime(item.lastPublishedAt).slice(5) : '未发布' }}
                </div>
              </div>
            </div>
          </div>

          <div class="px-4 py-2.5 studio-subtle border-t studio-border flex flex-wrap items-center justify-between gap-2">
            <a-space size="small" wrap>
              <a-button size="small" type="text" @click="router.push(`/streamers/${item.id}/songs`)">
                <template #icon><UnorderedListOutlined /></template>
                歌曲
              </a-button>
              <a-button size="small" type="text" @click="router.push(`/streamers/${item.id}/settings`)">
                <template #icon><SettingOutlined /></template>
                配置
              </a-button>
              <a-button size="small" type="text" @click="router.push(`/streamers/${item.id}/backups`)">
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
      <div class="max-h-380px overflow-y-auto divide-y studio-border border studio-border rounded-[6px]">
        <div
          v-for="(item, index) in orderDraft"
          :key="item.id"
          class="px-3 py-2 flex items-center justify-between gap-2"
        >
          <div class="flex items-center gap-2.5 min-w-0">
            <span class="text-xs studio-text-muted tabular-nums w-5 text-right">{{ index + 1 }}</span>
            <span
              class="w-2 h-2 rounded-full shrink-0"
              :style="{ backgroundColor: item.theme || '#1677FF' }"
            />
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
          class="studio-subtle rounded-[6px] p-3 text-sm space-y-1 max-h-220px overflow-y-auto"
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
