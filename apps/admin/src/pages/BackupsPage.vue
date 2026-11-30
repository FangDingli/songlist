<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { message } from 'antdv-next'
import { HistoryOutlined, ReloadOutlined, RollbackOutlined } from '@antdv-next/icons'
import { ApiError, eden, unwrap } from '../api/client'
import { loadStreamerDetail, syncStreamerRef } from '../stores/auth'
import { formatDateTime } from '../utils/format'
import EmptyState from '../components/EmptyState.vue'
import PublishButton from '../components/PublishButton.vue'

interface BackupItem {
  id: number
  createdAt: string
  songCount: number
}

const route = useRoute()
const streamerId = computed(() => String(route.params.id ?? '').toLowerCase())

const loading = ref(false)
const items = ref<BackupItem[]>([])
const restoreTarget = ref<BackupItem | null>(null)
const confirmText = ref('')
const restoring = ref(false)
const justRestored = ref(false)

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
        .restore.post({ confirm: confirmText.value.trim() }),
    )
    restoreTarget.value = null
    justRestored.value = true
    syncStreamerRef(streamerId.value, { dirty: true })
    await loadStreamerDetail(streamerId.value).catch(() => {})
    message.success(`已恢复至该快照（${res.songCount} 首歌），尚未自动发布，请手动点击「发布」同步线上`)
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
  <div class="space-y-4 max-w-860px">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 class="text-lg font-600 studio-text m-0">歌曲快照与恢复</h2>
        <p class="text-sm studio-text-secondary mt-0.5 mb-0">
          每次发布前自动保存一份歌曲快照，每个主播最多保留最近 2 条。
        </p>
      </div>
      <a-button :loading="loading" @click="fetchBackups">
        <template #icon><ReloadOutlined /></template>
        刷新
      </a-button>
    </div>

    <a-alert
      type="info"
      show-icon
      title="备份只在发布前生成，仅包含歌曲表数据（含排序与来源）；站点配置、别名与背景图不随快照恢复。恢复操作只改数据库，不会自动发布。"
    />

    <a-alert
      v-if="justRestored"
      type="success"
      show-icon
      title="歌曲快照已恢复到数据库（尚未同步线上）"
      description="核对歌曲列表无误后，请点击右侧发布按钮重新生成静态文件。"
    >
      <template #action>
        <PublishButton :streamer-id="streamerId" dirty label="立即发布" @published="justRestored = false" />
      </template>
    </a-alert>

    <a-spin :spinning="loading">
      <div v-if="!loading && items.length === 0" class="studio-surface">
        <EmptyState
          title="暂无歌曲备份"
          description="首次成功发布后，系统会自动在此保存发布前的歌曲快照。"
        />
      </div>

      <div v-else class="space-y-3">
        <div
          v-for="(item, idx) in items"
          :key="item.id"
          class="studio-surface studio-card-hover p-5 flex flex-wrap items-center justify-between gap-4"
        >
          <div class="flex items-center gap-3.5">
            <div class="w-11 h-11 rounded-xl bg-blue-500/12 text-blue-600 dark:text-blue-400 flex items-center justify-center text-lg shrink-0">
              <HistoryOutlined />
            </div>
            <div>
              <div class="flex items-center gap-2">
                <span class="font-600 text-base studio-text">{{ formatDateTime(item.createdAt) }}</span>
                <a-tag :color="idx === 0 ? 'blue' : 'default'">
                  {{ idx === 0 ? '最近一次发布快照' : '较早发布快照' }}
                </a-tag>
              </div>
              <div class="text-sm studio-text-secondary mt-0.5">
                包含 <strong class="studio-text">{{ item.songCount }}</strong> 首有效歌曲
              </div>
            </div>
          </div>

          <a-button @click="openRestore(item)">
            <template #icon><RollbackOutlined /></template>
            恢复此版本
          </a-button>
        </div>
      </div>
    </a-spin>

    <a-modal
      :open="Boolean(restoreTarget)"
      title="确认恢复歌曲快照"
      ok-text="确认恢复"
      cancel-text="取消"
      :confirm-loading="restoring"
      :ok-button-props="{ disabled: confirmText.trim().toLowerCase() !== streamerId }"
      @update:open="(v: boolean) => { if (!v) restoreTarget = null }"
      @ok="handleRestore"
    >
      <div v-if="restoreTarget" class="space-y-3 py-1 text-sm">
        <a-alert
          type="warning"
          show-icon
          title="恢复将用该快照中的歌曲替换当前数据库里的全部歌曲，且丢弃恢复前尚未发布的歌曲改动。"
        />
        <p class="m-0 studio-text">
          目标快照：<strong>{{ formatDateTime(restoreTarget.createdAt) }}</strong>（{{ restoreTarget.songCount }} 首）
        </p>
        <div>
          <p class="mb-1.5 studio-text">请输入主播 id <code>{{ streamerId }}</code> 以确认恢复：</p>
          <a-input v-model:value="confirmText" :placeholder="`输入 ${streamerId}`" />
        </div>
      </div>
    </a-modal>
  </div>
</template>
