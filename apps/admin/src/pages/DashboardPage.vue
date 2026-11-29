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
  SettingOutlined,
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
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 class="text-lg font-600 text-[#1F1F1F] m-0">
          {{ isAdmin ? '全部主播' : '我的主播' }}
        </h2>
        <p class="text-sm text-[#595959] mt-0.5 mb-0">
          数据修改仅保存在数据库，点击「发布」后才会同步到观众端静态页面。
        </p>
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

    <a-spin :spinning="loading">
      <EmptyState
        v-if="!loading && list.length === 0"
        title="还没有主播"
        :description="isAdmin ? '前往「账号管理」为核对过身份的主播开通账号与歌单。' : '当前账号暂未绑定主播，请联系管理员。'"
      >
        <a-button v-if="isAdmin" type="primary" @click="router.push('/admin/accounts')">
          前往账号管理新建主播
        </a-button>
      </EmptyState>

      <div v-else class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        <a-card
          v-for="item in list"
          :key="item.id"
          hoverable
          class="flex flex-col"
        >
          <template #title>
            <div class="flex items-center justify-between gap-2">
              <span class="truncate">{{ item.title || item.id }}</span>
              <DirtyBadge :dirty="item.dirty" :published="item.publishedRev > 0" />
            </div>
          </template>

          <div class="space-y-2 text-sm text-[#595959] mb-4">
            <div class="flex justify-between">
              <span>主播 ID</span>
              <code class="text-[#1F1F1F]">{{ item.id }}</code>
            </div>
            <div class="flex justify-between">
              <span>有效歌曲数</span>
              <strong class="text-[#1F1F1F]">{{ item.songCount }} 首</strong>
            </div>
            <div class="flex justify-between">
              <span>最近发布</span>
              <span>{{ formatDateTime(item.lastPublishedAt) }}</span>
            </div>
            <template v-if="isAdmin">
              <div class="flex justify-between">
                <span>绑定 UID</span>
                <span>
                  {{ item.accountUid }}
                  <a-tag
                    v-if="item.accountStatus === 'disabled'"
                    color="error"
                    class="ml-1 mr-0"
                  >
                    已禁用
                  </a-tag>
                </span>
              </div>
            </template>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-gray-100">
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
        </a-card>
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
        title="保存后会标记全部主播为未发布，请随后点击「发布全部」更新线上 streamers.json。"
        class="mb-3"
      />
      <div class="max-h-380px overflow-y-auto divide-y divide-gray-100 border border-gray-200 rounded">
        <div
          v-for="(item, index) in orderDraft"
          :key="item.id"
          class="px-3 py-2 flex items-center justify-between gap-2 bg-white"
        >
          <div class="flex items-center gap-2 min-w-0">
            <span class="text-xs text-gray-400 w-6">{{ index + 1 }}.</span>
            <span class="font-500 truncate">{{ item.title || item.id }}</span>
            <code class="text-xs text-gray-500">{{ item.id }}</code>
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
          <p class="text-sm mb-1.5">请输入 <code>发布全部</code> 以确认：</p>
          <a-input v-model:value="publishAllConfirm" placeholder="输入 发布全部" />
        </div>

        <div v-if="publishAllResult" class="border border-gray-200 rounded p-3 text-sm space-y-1 max-h-220px overflow-y-auto">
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
