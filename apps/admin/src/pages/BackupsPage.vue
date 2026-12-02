<script setup lang="ts">
import { ClockCircleOutlined, CustomerServiceOutlined, ReloadOutlined, RollbackOutlined } from '@antdv-next/icons'
import { App } from 'antdv-next'
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { ApiError, eden, unwrap } from '../api/client'
import EmptyState from '../components/EmptyState.vue'
import PublishButton from '../components/PublishButton.vue'
import RelativeTime from '../components/RelativeTime.vue'
import { auth, loadStreamerDetail, syncStreamerRef } from '../stores/auth'
import { formatDateTime, formatNumber } from '../utils/format'

interface BackupItem {
  id: number
  createdAt: string
  songCount: number
}

const { message } = App.useApp()
const route = useRoute()
const streamerId = computed(() => String(route.params.id ?? '').toLowerCase())
const currentSongCount = computed(() => (auth.current?.id === streamerId.value ? auth.current.songCount : null))

const loading = ref(false)
const items = ref<BackupItem[]>([])
const restoreTarget = ref<BackupItem | null>(null)
const confirmText = ref('')
const restoring = ref(false)
const justRestored = ref(false)

function songDeltaMeta(backupCount: number): { text: string; color: 'default' | 'success' | 'warning' } | null {
  if (currentSongCount.value === null) return null
  const diff = backupCount - currentSongCount.value
  if (diff === 0) return { text: '与当前曲目数一致', color: 'default' }
  if (diff > 0) return { text: `比当前多 ${diff} 首`, color: 'success' }
  return { text: `比当前少 ${Math.abs(diff)} 首`, color: 'warning' }
}

async function fetchBackups() {
  if (!streamerId.value) return
  loading.value = true
  try {
    const res = await unwrap(eden.api.streamers({ id: streamerId.value }).backups.get())
    items.value = res.items
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '加载歌曲备份失败')
  } finally {
    loading.value = false
  }
}

function openRestore(item: BackupItem) {
  restoreTarget.value = item
  confirmText.value = ''
}

async function handleRestore() {
  if (!restoreTarget.value) return
  if (confirmText.value.trim().toLowerCase() !== streamerId.value) {
    message.warning(`请输入主播 id「${streamerId.value}」确认恢复`)
    return
  }
  restoring.value = true
  try {
    const res = await unwrap(
      eden.api
        .streamers({ id: streamerId.value })
        .backups({ backupId: String(restoreTarget.value.id) })
        .restore.post({ confirm: confirmText.value.trim() })
    )
    restoreTarget.value = null
    justRestored.value = true
    syncStreamerRef(streamerId.value, { dirty: true })
    await loadStreamerDetail(streamerId.value).catch(() => {})
    message.success(`已恢复至该快照（${res.songCount} 首歌），请核对后手动点击「发布」同步线上`)
    await fetchBackups()
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '恢复备份失败')
  } finally {
    restoring.value = false
  }
}

watch(streamerId, () => {
  justRestored.value = false
  fetchBackups()
})

onMounted(() => {
  fetchBackups()
})
</script>

<template>
  <div class="space-y-5 max-w-960px">
    <!-- 页面标题栏 -->
    <div class="flex flex-wrap items-end justify-between gap-4">
      <div>
        <div class="console-eyebrow">SNAPSHOTS · /{{ streamerId }}</div>
        <div class="flex items-center gap-2.5 mt-1">
          <h1 class="text-xl font-600 a-color-text m-0">歌曲备份</h1>
          <a-tag class="m-0! font-mono tabular-nums">{{ items.length }} / 2 槽位</a-tag>
        </div>
        <p class="text-xs a-color-text-secondary mt-1 mb-0">
          每次发布前自动留存最近 2 份歌曲快照（按内容哈希去重），仅包含歌曲表行，不影响站点配置、别名与背景图。
        </p>
      </div>

      <a-button :loading="loading" @click="fetchBackups">
        <template #icon><ReloadOutlined /></template>
        刷新
      </a-button>
    </div>

    <!-- 恢复成功后引导发布 -->
    <a-alert
      v-if="justRestored"
      type="success"
      show-icon
      title="歌曲快照已恢复到数据库（尚未自动发布上线）"
      description="建议先前往「歌曲管理」核对曲目无误，再点击右侧按钮发布静态产物。"
    >
      <template #action>
        <PublishButton
          :streamer-id="streamerId"
          dirty
          size="small"
          label="立即发布上线"
          @published="justRestored = false"
        />
      </template>
    </a-alert>

    <!-- 双槽位状态卡 -->
    <a-spin :spinning="loading">
      <div v-if="!loading && items.length === 0" class="console-panel">
        <EmptyState
          title="还没有歌曲快照"
          description="首次成功发布歌单后，系统会自动在此留存发布前的歌曲快照，用于误操作后的安全回滚。"
        />
      </div>

      <div v-else class="grid grid-cols-1 md:grid-cols-2 gap-4">
        <article
          v-for="slotIdx in [0, 1]"
          :key="slotIdx"
          class="console-panel p-5 flex flex-col justify-between gap-4"
          :style="
            items[slotIdx]
              ? {
                  borderTopWidth: '3px',
                  borderTopColor: slotIdx === 0 ? 'var(--ant-color-primary)' : 'var(--studio-teal)'
                }
              : {}
          "
        >
          <template v-if="items[slotIdx]">
            <div class="space-y-3">
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2">
                  <span class="font-mono text-xs font-600 a-color-text-tertiary">SLOT 0{{ slotIdx + 1 }}</span>
                  <a-tag :color="slotIdx === 0 ? 'blue' : 'cyan'" class="m-0!">
                    {{ slotIdx === 0 ? '最近一次发布快照' : '较早发布快照' }}
                  </a-tag>
                </div>
                <code>#{{ items[slotIdx]!.id }}</code>
              </div>

              <div>
                <div class="text-base font-600 a-color-text tabular-nums">
                  {{ formatDateTime(items[slotIdx]!.createdAt) }}
                </div>
                <div class="text-xs a-color-text-tertiary mt-1 inline-flex items-center gap-1">
                  <ClockCircleOutlined />
                  <RelativeTime :datetime="items[slotIdx]!.createdAt" :tooltip="false" />
                </div>
              </div>

              <div class="pt-3 border-t a-border-border-secondary flex items-center justify-between gap-2 flex-wrap">
                <span class="inline-flex items-center gap-1.5 text-sm font-600 a-color-text tabular-nums">
                  <CustomerServiceOutlined class="a-color-text-tertiary" />
                  {{ formatNumber(items[slotIdx]!.songCount) }} 首歌曲
                </span>
                <a-tag
                  v-if="songDeltaMeta(items[slotIdx]!.songCount)"
                  :color="songDeltaMeta(items[slotIdx]!.songCount)!.color"
                  class="m-0!"
                >
                  {{ songDeltaMeta(items[slotIdx]!.songCount)!.text }}
                </a-tag>
              </div>
            </div>

            <div class="pt-2 flex justify-end">
              <a-button @click="openRestore(items[slotIdx]!)">
                <template #icon><RollbackOutlined /></template>
                恢复此快照
              </a-button>
            </div>
          </template>

          <template v-else>
            <div class="py-6 text-center space-y-1.5">
              <div class="font-mono text-xs a-color-text-tertiary">SLOT 0{{ slotIdx + 1 }}</div>
              <div class="text-sm font-600 a-color-text-secondary">空闲槽位</div>
              <p class="text-xs a-color-text-tertiary m-0">下一次歌曲内容变更并发布后，将自动留存新快照到此槽位。</p>
            </div>
          </template>
        </article>
      </div>
    </a-spin>

    <a-alert
      type="info"
      show-icon
      title="恢复机制说明：恢复操作只替换数据库中的歌曲列表，不会自动发布。确认无误后需手动点击顶部「发布」按钮同步到观众端。"
    />

    <!-- 恢复二次确认弹窗 -->
    <a-modal
      :open="Boolean(restoreTarget)"
      title="确认恢复歌曲快照"
      ok-text="确认恢复至数据库"
      cancel-text="取消"
      :confirm-loading="restoring"
      :width="460"
      :ok-button-props="{ disabled: confirmText.trim().toLowerCase() !== streamerId }"
      @update:open="
        (v: boolean) => {
          if (!v) restoreTarget = null
        }
      "
      @ok="handleRestore"
    >
      <div v-if="restoreTarget" class="space-y-4 pt-2">
        <a-alert
          type="warning"
          show-icon
          title="恢复将用该快照替换当前数据库里的全部歌曲，并丢弃尚未发布的歌曲改动（不会自动发布上线）。"
        />

        <a-descriptions bordered size="small" :column="1">
          <a-descriptions-item label="快照编号">
            <code>#{{ restoreTarget.id }}</code>
          </a-descriptions-item>
          <a-descriptions-item label="备份时间">
            <span class="tabular-nums">{{ formatDateTime(restoreTarget.createdAt) }}</span>
          </a-descriptions-item>
          <a-descriptions-item label="包含曲目">
            <span class="font-600 tabular-nums">{{ formatNumber(restoreTarget.songCount) }} 首</span>
          </a-descriptions-item>
        </a-descriptions>

        <div>
          <p class="mb-1.5 text-xs a-color-text">
            请输入主播 ID
            <code>{{ streamerId }}</code>
            以确认恢复：
          </p>
          <a-input v-model:value="confirmText" :placeholder="`输入 ${streamerId}`" />
        </div>
      </div>
    </a-modal>
  </div>
</template>
