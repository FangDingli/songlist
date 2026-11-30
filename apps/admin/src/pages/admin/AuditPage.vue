<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { message, type TableColumnsType } from 'antdv-next'
import type { AuditAction } from '@songlist/shared'
import { ReloadOutlined } from '@antdv-next/icons'
import { ApiError, eden, unwrap } from '../../api/client'
import { formatDateTime } from '../../utils/format'

interface AuditItem {
  id: number
  actor: { id: number; uid: string; role: string } | null
  action: AuditAction
  targetType: string | null
  targetId: string | null
  detail: Record<string, unknown> | null
  ip: string | null
  createdAt: string
}

const ACTION_LABELS: Record<AuditAction, { label: string; color: string }> = {
  login_failed: { label: '登录失败', color: 'error' },
  password_changed: { label: '修改/重置密码', color: 'orange' },
  account_changed: { label: '账号变更', color: 'purple' },
  import_replaced: { label: '全量覆盖导入', color: 'volcano' },
  published: { label: '发布歌单', color: 'success' },
  restored: { label: '恢复歌曲快照', color: 'blue' },
}

const loading = ref(false)
const items = ref<AuditItem[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = ref(50)
const actionFilter = ref<AuditAction | undefined>(undefined)

const columns: TableColumnsType<AuditItem> = [
  { title: '时间', key: 'createdAt', width: 170 },
  { title: '动作', key: 'action', width: 140 },
  { title: '操作者', key: 'actor', width: 160 },
  { title: '目标', key: 'target', width: 160 },
  { title: '详情', key: 'detail' },
  { title: 'IP', dataIndex: 'ip', key: 'ip', width: 130 },
]

async function fetchAudit() {
  loading.value = true
  try {
    const res = await unwrap(
      eden.api.admin.audit.get({
        query: {
          action: actionFilter.value,
          page: page.value,
          pageSize: pageSize.value,
        },
      }),
    )
    items.value = res.items
    total.value = res.total
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '加载审计日志失败')
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  fetchAudit()
})
</script>

<template>
  <div class="space-y-4">
    <div class="studio-surface p-4 sm:px-5 space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-base font-600 studio-text m-0">审计日志</h2>
          <p class="text-xs studio-text-secondary mt-0.5 mb-0">
            仅记录 6 类关键/安全事件（登录失败、改密、账号变更、全量覆盖导入、发布、恢复快照）。
          </p>
        </div>

        <a-button :loading="loading" @click="fetchAudit">
          <template #icon><ReloadOutlined /></template>
          刷新
        </a-button>
      </div>

      <div class="flex flex-wrap items-center gap-1.5 pt-2 border-t studio-border">
        <button
          type="button"
          class="tag-chip"
          :class="{ 'tag-chip-active': !actionFilter }"
          @click="() => { actionFilter = undefined; page = 1; fetchAudit() }"
        >
          全部事件
        </button>
        <button
          v-for="(meta, key) in ACTION_LABELS"
          :key="key"
          type="button"
          class="tag-chip"
          :class="{ 'tag-chip-active': actionFilter === key }"
          @click="() => { actionFilter = actionFilter === key ? undefined : (key as AuditAction); page = 1; fetchAudit() }"
        >
          {{ meta.label }}
        </button>
      </div>
    </div>

    <a-card :styles="{ body: { padding: '12px' } }">
      <a-table
        :loading="loading"
        :columns="columns"
        :data-source="items"
        row-key="id"
        :pagination="{
          current: page,
          pageSize,
          total,
          showSizeChanger: true,
          showTotal: (t: number) => `共 ${t} 条记录`,
          onChange: (p: number, ps: number) => { page = p; pageSize = ps; fetchAudit() },
        }"
        :scroll="{ x: 960 }"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'createdAt'">
            {{ formatDateTime(record.createdAt) }}
          </template>
          <template v-else-if="column.key === 'action'">
            <a-tag :color="ACTION_LABELS[record.action as AuditAction]?.color">
              {{ ACTION_LABELS[record.action as AuditAction]?.label ?? record.action }}
            </a-tag>
          </template>
          <template v-else-if="column.key === 'actor'">
            <span v-if="record.actor">UID {{ record.actor.uid }} ({{ record.actor.role }})</span>
            <span v-else class="studio-text-muted">system</span>
          </template>
          <template v-else-if="column.key === 'target'">
            <code v-if="record.targetId">{{ record.targetType }}:{{ record.targetId }}</code>
            <span v-else class="studio-text-muted">—</span>
          </template>
          <template v-else-if="column.key === 'detail'">
            <code v-if="record.detail" class="text-xs break-all">{{ JSON.stringify(record.detail) }}</code>
            <span v-else class="studio-text-muted">—</span>
          </template>
        </template>
      </a-table>
    </a-card>
  </div>
</template>
