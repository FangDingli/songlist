<script setup lang="ts">
import { ReloadOutlined } from '@antdv-next/icons'
import type { AuditAction } from '@songlist/shared'
import { App, type TableColumnsType } from 'antdv-next'
import { onMounted, ref } from 'vue'
import { ApiError, eden, unwrap } from '../../api/client'
import EmptyState from '../../components/EmptyState.vue'
import RelativeTime from '../../components/RelativeTime.vue'
import { useAutoHeightATable } from '../../composables/useAutoHeightATable'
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

const ACTION_META: Record<AuditAction, { label: string; tagColor: string; dotColor: string }> = {
  login_failed: { label: '登录失败', tagColor: 'error', dotColor: '#FF4D4F' },
  password_changed: { label: '修改 / 重置密码', tagColor: 'warning', dotColor: '#FAAD14' },
  account_changed: { label: '账号变更', tagColor: 'purple', dotColor: '#722ED1' },
  import_replaced: { label: '全量覆盖导入', tagColor: 'orange', dotColor: '#FA8C16' },
  published: { label: '发布歌单', tagColor: 'success', dotColor: '#52C41A' },
  restored: { label: '恢复歌曲快照', tagColor: 'blue', dotColor: '#1677FF' }
}

const ACCOUNT_CHANGE_LABELS: Record<string, string> = {
  create_streamer: '开通主播账号',
  create_admin: '新建管理员',
  create_admin_cli: 'CLI 引导管理员',
  disable: '禁用账号',
  enable: '重新启用账号',
  change_uid: '修改 B 站 UID',
  change_liveroom: '修改直播间 ID',
  unpublish_streamer: '下线主播页面',
  delete_streamer: '删除主播及账号'
}

const LOGIN_REASON_LABELS: Record<string, string> = {
  bad_password: '密码错误',
  unknown_identifier: '账号不存在',
  disabled: '账号已禁用'
}

const { message } = App.useApp()
const { bindTableWrapper, scrollY } = useAutoHeightATable({ hasPagination: true })

const loading = ref(false)
const items = ref<AuditItem[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = ref(50)
const actionFilter = ref<AuditAction | undefined>(undefined)

const columns: TableColumnsType<AuditItem> = [
  { title: '时间', key: 'createdAt', width: 176 },
  { title: '事件类型', key: 'action', width: 136 },
  { title: '操作者', key: 'actor', width: 172 },
  { title: '目标', key: 'target', width: 152, ellipsis: { showTitle: false } },
  { title: '事件摘要', key: 'summary', width: 296, ellipsis: { showTitle: false } },
  { title: '来源 IP', key: 'ip', width: 132 }
]

/** 将 6 类审计事件的 detail 字段翻译为可读中文摘要（与后端 insertAudit 实际字段对齐） */
function summarizeDetail(item: AuditItem): string {
  const d = item.detail
  if (!d) return '—'
  const parts: string[] = []
  if (item.action === 'published') {
    if (d.publishedRev !== undefined) parts.push(`版本 rev ${d.publishedRev}`)
    if (d.songCount !== undefined) parts.push(`${d.songCount} 首歌曲`)
    if (d.durationMs !== undefined) parts.push(`耗时 ${d.durationMs}ms`)
  } else if (item.action === 'import_replaced') {
    if (d.added !== undefined) parts.push(`写入 ${d.added} 首`)
    if (d.deleted !== undefined) parts.push(`软删旧歌 ${d.deleted} 首`)
    if (d.sourceType) parts.push(`来源 ${String(d.sourceType)}`)
  } else if (item.action === 'restored') {
    if (d.backupId !== undefined) parts.push(`快照 #${d.backupId}`)
    if (d.songCount !== undefined) parts.push(`恢复 ${d.songCount} 首`)
  } else if (item.action === 'login_failed') {
    const id = d.identifier ?? d.uid
    if (id) parts.push(`输入 ${String(id)}`)
    if (d.reason) parts.push(LOGIN_REASON_LABELS[String(d.reason)] ?? String(d.reason))
  } else if (item.action === 'account_changed') {
    const ch = d.change ? String(d.change) : ''
    if (ch) parts.push(ACCOUNT_CHANGE_LABELS[ch] ?? ch)
    if (d.streamerId) parts.push(`/${String(d.streamerId)}`)
    if (d.unpublished === true) parts.push('已同步下线')
    if (d.hadPublished === true) parts.push('已撤下线上页面')
    if (d.prevUid && d.nextUid) parts.push(`${String(d.prevUid)} → ${String(d.nextUid)}`)
    else if (d.prevLiveroomId !== undefined || d.nextLiveroomId !== undefined) {
      parts.push(`${String(d.prevLiveroomId || '空')} → ${String(d.nextLiveroomId || '空')}`)
    } else if (d.uid) parts.push(`UID ${String(d.uid)}`)
  } else if (item.action === 'password_changed') {
    if (d.by === 'admin') parts.push('管理员重置密码')
    else if (d.by === 'self') parts.push('用户本人改密')
  }
  return parts.length > 0 ? parts.join(' · ') : '—'
}

async function fetchAudit() {
  loading.value = true
  try {
    const res = await unwrap(
      eden.api.admin.audit.get({
        query: {
          action: actionFilter.value,
          page: page.value,
          pageSize: pageSize.value
        }
      })
    )
    items.value = res.items
    total.value = res.total
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '加载审计日志失败')
  } finally {
    loading.value = false
  }
}

function selectAction(action?: AuditAction) {
  actionFilter.value = actionFilter.value === action ? undefined : action
  page.value = 1
  fetchAudit()
}

function clearActionFilter() {
  actionFilter.value = undefined
  page.value = 1
  fetchAudit()
}

onMounted(() => {
  fetchAudit()
})
</script>

<template>
  <div class="space-y-4">
    <!-- 顶部标头 -->
    <div class="flex flex-wrap items-end justify-between gap-4">
      <div>
        <div class="console-eyebrow">SECURITY &amp; PUBLISH TRAIL</div>
        <h1 class="text-xl font-600 a-color-text mt-1 mb-0">审计日志</h1>
        <p class="text-xs a-color-text-secondary mt-1 mb-0">
          只记录 6 类关键与安全事件（登录失败、改密、账号变更、全量覆盖导入、发布、恢复快照），展开行可查看原始 JSON。
        </p>
      </div>

      <AButton :loading="loading" @click="fetchAudit">
        <template #icon><ReloadOutlined /></template>
        刷新
      </AButton>
    </div>

    <!-- 筛选栏与表格容器（滚动发生在 ATable 内部，分页固定可见） -->
    <section class="console-panel overflow-hidden">
      <div
        class="px-4 py-3 a-bg-fill-quaternary border-b a-border-border-secondary flex flex-wrap items-center justify-between gap-3"
      >
        <div class="flex flex-wrap items-center gap-1.5">
          <AButton
            size="small"
            :autoInsertSpace="false"
            :color="!actionFilter ? 'primary' : 'default'"
            :variant="!actionFilter ? 'solid' : 'outlined'"
            @click="clearActionFilter"
          >
            全部事件
          </AButton>
          <AButton
            v-for="(meta, key) in ACTION_META"
            :key="key"
            size="small"
            :autoInsertSpace="false"
            :color="actionFilter === key ? 'primary' : 'default'"
            :variant="actionFilter === key ? 'solid' : 'outlined'"
            @click="selectAction(key as AuditAction)"
          >
            <span
              class="w-1.5 h-1.5 rounded-full shrink-0 inline-block mr-1.5"
              :style="{ backgroundColor: actionFilter === key ? 'currentColor' : meta.dotColor }"
            />
            <span>{{ meta.label }}</span>
          </AButton>
        </div>

        <span class="text-xs a-color-text-tertiary tabular-nums shrink-0">共 {{ total }} 条</span>
      </div>

      <EmptyState
        v-if="!loading && items.length === 0"
        title="暂无匹配的审计记录"
        description="当前筛选条件下还没有记录到关键安全或发布事件。"
      >
        <AButton v-if="actionFilter" @click="clearActionFilter">查看全部事件</AButton>
      </EmptyState>

      <div v-else :ref="bindTableWrapper" class="w-full">
        <ATable
          :loading="loading"
          :columns="columns"
          :dataSource="items"
          rowKey="id"
          size="middle"
          :expandable="{
            rowExpandable: (record: AuditItem) => Boolean(record.detail)
          }"
          :pagination="{
            current: page,
            pageSize,
            total,
            showSizeChanger: true,
            showTotal: (t: number) => `共 ${t} 条事件`,
            onChange: (p: number, ps: number) => {
              page = p
              pageSize = ps
              fetchAudit()
            }
          }"
          :scroll="{ y: scrollY }"
        >
          <template #bodyCell="{ column, record }">
            <template v-if="column.key === 'createdAt'">
              <div class="leading-tight">
                <div class="text-xs font-600 a-color-text">
                  <RelativeTime :datetime="record.createdAt" />
                </div>
                <div class="text-[11px] font-mono a-color-text-tertiary tabular-nums mt-0.5">
                  {{ formatDateTime(record.createdAt) }}
                </div>
              </div>
            </template>

            <template v-else-if="column.key === 'action'">
              <ATag :color="ACTION_META[record.action]?.tagColor ?? 'default'" class="m-0!">
                {{ ACTION_META[record.action]?.label ?? record.action }}
              </ATag>
            </template>

            <template v-else-if="column.key === 'actor'">
              <div v-if="record.actor" class="flex items-center gap-1.5 flex-nowrap text-xs">
                <span class="font-mono a-color-text tabular-nums">{{ record.actor.uid }}</span>
                <ATag
                  :color="record.actor.role === 'admin' ? 'blue' : 'default'"
                  class="m-0! text-[10px]! leading-16px! px-1.5! shrink-0"
                >
                  {{ record.actor.role === 'admin' ? '管理员' : '主播' }}
                </ATag>
              </div>
              <span v-else class="font-mono text-xs a-color-text-tertiary">system</span>
            </template>

            <template v-else-if="column.key === 'target'">
              <ATooltip v-if="record.targetId" :title="`${record.targetType}:${record.targetId}`" placement="topLeft">
                <code class="ellipsis-text">{{ record.targetType }}:{{ record.targetId }}</code>
              </ATooltip>
              <span v-else class="a-color-text-tertiary">—</span>
            </template>

            <template v-else-if="column.key === 'summary'">
              <ATooltip :title="summarizeDetail(record)" placement="topLeft">
                <span class="ellipsis-text text-xs a-color-text-secondary">{{ summarizeDetail(record) }}</span>
              </ATooltip>
            </template>

            <template v-else-if="column.key === 'ip'">
              <span class="font-mono text-xs a-color-text-tertiary tabular-nums">{{ record.ip || '—' }}</span>
            </template>
          </template>

          <template #expandedRowRender="{ record }">
            <pre
              class="m-0 p-3 rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary text-xs font-mono a-color-text overflow-x-auto"
              >{{ JSON.stringify(record.detail, null, 2) }}</pre>
          </template>
        </ATable>
      </div>
    </section>
  </div>
</template>
