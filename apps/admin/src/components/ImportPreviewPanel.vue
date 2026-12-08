<script setup lang="ts">
import {
  CheckCircleOutlined,
  CloseCircleOutlined,
  LockOutlined,
  SearchOutlined,
  WarningOutlined
} from '@antdv-next/icons'
import { App, type SegmentedProps } from 'antdv-next'
import { computed, reactive, ref, watch } from 'vue'
import { ApiError, eden, unwrap } from '../api/client'
import { loadStreamerDetail, syncStreamerRef } from '../stores/auth'
import { formatNumber } from '../utils/format'

type DecisionChoice = 'pending' | 'skip' | 'add_anyway' | 'reuse' | 'force_new'
type SongMergeField = 'title' | 'singer' | 'lang' | 'genre' | 'sc' | 'paid' | 'remark' | 'video'

interface ProtectedFieldDiff {
  field: SongMergeField
  currentValue: string
  incomingValue: string
  provenance: string
}

interface PreviewRow {
  rowNo: number
  raw: {
    title: string
    singer: string
    lang: string
    genre: string
    sc: string | null
    paid: string | null
    remark: string | null
    video: string | null
  }
  decision: DecisionChoice
  matchedSongId?: number
  matchedSongIds: number[]
  protectedDiffs: Record<number, ProtectedFieldDiff[]>
}

interface PreviewMatch {
  songId: number
  title: string
  singer: string
  lang: string
  genre: string
  sc: string | null
  paid: string | null
  remark: string | null
  video: string | null
  position: number
  source: string
  fieldProvenance: Record<string, string>
}

interface PreviewGroup {
  normalizedTitle: string
  hasConflict: boolean
  isBatchDuplicate: boolean
  hasDbMatch: boolean
  rows: PreviewRow[]
  matches: PreviewMatch[]
}

interface PreviewData {
  batch: {
    id: number
    streamerId: string
    sourceType: 'excel' | 'starlwr' | '2some'
    sourceId: number | null
    mode: 'append' | 'replace'
    status: string
    createdAt: string
    expiresAt: string | null
  }
  summary: {
    total: number
    new: number
    duplicateRows: number
    conflictGroups: number
    pendingRows: number
    warnings: number
  }
  groups: PreviewGroup[]
  total: number
  page: number
  pageSize: number
  configPatch: Record<string, unknown> | null
  warnings: string[]
}

interface RowDecisionState {
  decision: DecisionChoice
  matchedSongId?: number
  overrides: SongMergeField[]
}

const FIELD_LABELS: Record<SongMergeField, string> = {
  title: '歌名',
  singer: '歌手',
  lang: '语种',
  genre: '类型',
  sc: 'SC',
  paid: '付费',
  remark: '备注',
  video: '歌切'
}

const CONFIG_LABELS: Record<string, string> = {
  title: '歌单标题',
  subtitle: '副标题',
  avatar: '静态头像 URL',
  avatarManual: '手动指定头像',
  theme: '主题种子色',
  themeForced: '强制原色',
  mobileCols: '手机端列数',
  orderTemplate: '点歌口令模板',
  liveroomId: '直播间 ID（仅管理员生效）'
}

const props = defineProps<{
  batchId: number
  streamerId: string
}>()

const emit = defineEmits<{
  applied: [result: { batchId: number; stats: { added: number; updated: number; skipped: number; deleted: number }; dataRev: number }]
  cancelled: []
}>()

const { message } = App.useApp()

const loading = ref(false)
const applying = ref(false)
const cancelling = ref(false)
const preview = ref<PreviewData | null>(null)
const filter = ref<'conflicts' | 'all'>('conflicts')
const searchQuery = ref('')
const page = ref(1)
const pageSize = ref(20)
const syncConfig = ref(false)

/** 记录所有已修改或待决的决策状态（跨分页持久保存在客户端） */
const decisionState = reactive<Record<number, RowDecisionState>>({})

const replaceConfirmOpen = ref(false)
const replaceConfirmInput = ref('')

const filterOptions = computed<SegmentedProps['options']>(() => [
  {
    label: `仅看冲突 (${preview.value?.summary.conflictGroups ?? 0})`,
    value: 'conflicts'
  },
  {
    label: '查看全部',
    value: 'all'
  }
])

const resolvedPendingCount = computed(() => {
  if (!preview.value) return 0
  let unresolved = preview.value.summary.pendingRows
  for (const g of preview.value.groups) {
    for (const r of g.rows) {
      if (r.decision === 'pending') {
        const st = decisionState[r.rowNo]
        if (st && st.decision !== 'pending') {
          unresolved = Math.max(0, unresolved - 1)
        }
      }
    }
  }
  return unresolved
})

function ensureRowState(row: PreviewRow): RowDecisionState {
  if (!decisionState[row.rowNo]) {
    decisionState[row.rowNo] = {
      decision: row.decision,
      matchedSongId: row.matchedSongId ?? (row.matchedSongIds.length === 1 ? row.matchedSongIds[0] : undefined),
      overrides: []
    }
  }
  return decisionState[row.rowNo]!
}

function getRowDecision(row: PreviewRow): RowDecisionState {
  return decisionState[row.rowNo] ?? {
    decision: row.decision,
    matchedSongId: row.matchedSongId ?? (row.matchedSongIds.length === 1 ? row.matchedSongIds[0] : undefined),
    overrides: []
  }
}

function setRowDecision(row: PreviewRow, next: DecisionChoice, group: PreviewGroup) {
  const st = ensureRowState(row)
  st.decision = next
  if (next === 'reuse' && !st.matchedSongId && group.matches.length > 0) {
    st.matchedSongId = group.matches[0]!.songId
  }
}

function setRowMatchId(row: PreviewRow, songId: number) {
  const st = ensureRowState(row)
  st.matchedSongId = songId
  st.overrides = []
}

function setRowOverrides(row: PreviewRow, vals: unknown) {
  const st = ensureRowState(row)
  st.overrides = Array.isArray(vals) ? (vals.filter((v): v is SongMergeField => typeof v === 'string') as SongMergeField[]) : []
}

function activeProtectedDiffs(row: PreviewRow): ProtectedFieldDiff[] {
  const st = getRowDecision(row)
  if (st.decision !== 'reuse' || !st.matchedSongId) return []
  return row.protectedDiffs[st.matchedSongId] ?? []
}

function applyBatchShortcut(action: 'recommended' | 'skip_pending' | 'new_pending') {
  if (!preview.value) return
  const mode = preview.value.batch.mode
  const newChoice: DecisionChoice = mode === 'append' ? 'add_anyway' : 'force_new'

  for (const g of preview.value.groups) {
    for (const r of g.rows) {
      if (action === 'recommended') {
        decisionState[r.rowNo] = {
          decision: r.decision,
          matchedSongId: r.matchedSongId ?? (r.matchedSongIds.length === 1 ? r.matchedSongIds[0] : undefined),
          overrides: []
        }
      } else {
        const cur = getRowDecision(r)
        if (cur.decision === 'pending') {
          decisionState[r.rowNo] = {
            decision: action === 'skip_pending' ? 'skip' : newChoice,
            matchedSongId: cur.matchedSongId,
            overrides: []
          }
        }
      }
    }
  }
  message.info(
    action === 'recommended'
      ? '当前页已重置为系统推荐决策'
      : action === 'skip_pending'
        ? '当前页所有待决行已设为「跳过」'
        : '当前页所有待决行已设为「作为新歌新增」'
  )
}

async function fetchPreview() {
  loading.value = true
  try {
    const res = await unwrap(
      eden.api.imports({ batchId: String(props.batchId) }).get({
        query: {
          page: page.value,
          pageSize: pageSize.value,
          q: searchQuery.value.trim() || undefined,
          filter: filter.value
        }
      })
    )
    preview.value = res as PreviewData
    // 若仅看冲突结果为空（无任何冲突），自动切到查看全部，方便用户核对
    if (filter.value === 'conflicts' && res.summary.conflictGroups === 0 && !searchQuery.value.trim()) {
      filter.value = 'all'
      await fetchPreview()
      return
    }
    for (const g of preview.value.groups) {
      for (const r of g.rows) {
        ensureRowState(r)
      }
    }
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '加载导入预览失败')
  } finally {
    loading.value = false
  }
}

function handleFilterChange(val: unknown) {
  filter.value = val === 'all' ? 'all' : 'conflicts'
  page.value = 1
  fetchPreview()
}

function buildDecisionPayload() {
  const list: Array<{
    rowNo: number
    decision: 'skip' | 'add_anyway' | 'reuse' | 'force_new'
    matchedSongId?: number
    overrides?: SongMergeField[]
  }> = []
  for (const [rowNoStr, st] of Object.entries(decisionState)) {
    if (st.decision === 'pending') continue
    list.push({
      rowNo: Number(rowNoStr),
      decision: st.decision,
      ...(st.decision === 'reuse' && st.matchedSongId ? { matchedSongId: st.matchedSongId } : {}),
      ...(st.decision === 'reuse' && st.overrides.length > 0 ? { overrides: st.overrides } : {})
    })
  }
  return list
}

function triggerApply() {
  if (!preview.value) return
  if (preview.value.batch.mode === 'replace') {
    replaceConfirmInput.value = ''
    replaceConfirmOpen.value = true
    return
  }
  void executeApply()
}

async function executeApply() {
  if (!preview.value) return
  if (
    preview.value.batch.mode === 'replace' &&
    replaceConfirmInput.value.trim().toLowerCase() !== props.streamerId
  ) {
    message.warning(`全量覆盖请输入主播 id「${props.streamerId}」确认`)
    return
  }

  applying.value = true
  try {
    const res = await unwrap(
      eden.api.imports({ batchId: String(props.batchId) }).apply.post({
        decisions: buildDecisionPayload(),
        syncConfig: syncConfig.value
      })
    )
    replaceConfirmOpen.value = false
    syncStreamerRef(props.streamerId, { dirty: true })
    await loadStreamerDetail(props.streamerId).catch(() => {})
    message.success(
      `导入已应用：新增 ${res.stats.added} 首、更新 ${res.stats.updated} 首、跳过 ${res.stats.skipped} 首、软删 ${res.stats.deleted} 首（未自动发布）`
    )
    emit('applied', res)
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '应用导入失败')
  } finally {
    applying.value = false
  }
}

async function handleCancel() {
  cancelling.value = true
  try {
    await unwrap(eden.api.imports({ batchId: String(props.batchId) }).delete())
    message.info('已取消本次导入预览')
    emit('cancelled')
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '取消预览失败')
  } finally {
    cancelling.value = false
  }
}

watch(
  () => props.batchId,
  () => {
    for (const k of Object.keys(decisionState)) {
      delete decisionState[Number(k)]
    }
    page.value = 1
    filter.value = 'conflicts'
    searchQuery.value = ''
    syncConfig.value = false
    fetchPreview()
  },
  { immediate: true }
)
</script>

<template>
  <ASpin :spinning="loading">
    <div v-if="preview" class="space-y-4">
      <!-- 顶部批次摘要 -->
      <div class="console-panel p-4 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="font-600 text-sm a-color-text">批次 #{{ preview.batch.id }}</span>
            <ATag color="blue" class="m-0!">
              {{
                preview.batch.sourceType === 'excel'
                  ? 'Excel 文件'
                  : preview.batch.sourceType === 'starlwr'
                    ? 'songlist.cc'
                    : '2some.ren'
              }}
            </ATag>
            <ATag :color="preview.batch.mode === 'replace' ? 'warning' : 'success'" class="m-0!">
              {{ preview.batch.mode === 'replace' ? '全量覆盖模式' : '追加导入模式' }}
            </ATag>
          </div>

          <ASpace :size="8">
            <APopconfirm
              title="确定放弃本次导入预览？已解析的临时数据将被立即清理。"
              okText="取消预览"
              cancelText="保留"
              @confirm="handleCancel"
            >
              <AButton :loading="cancelling">
                <template #icon><CloseCircleOutlined /></template>
                取消预览
              </AButton>
            </APopconfirm>

            <AButton type="primary" :loading="applying" @click="triggerApply">
              <template #icon><CheckCircleOutlined /></template>
              确认应用导入
            </AButton>
          </ASpace>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-2 border-t a-border-border-secondary">
          <div class="px-3 py-2 rounded-md a-bg-fill-quaternary">
            <div class="text-xs a-color-text-tertiary">导入总行数</div>
            <div class="text-base font-600 a-color-text tabular-nums mt-0.5">
              {{ formatNumber(preview.summary.total) }}
            </div>
          </div>
          <div class="px-3 py-2 rounded-md a-bg-fill-quaternary">
            <div class="text-xs a-color-text-tertiary">全新歌曲</div>
            <div class="text-base font-600 a-color-success tabular-nums mt-0.5">
              {{ formatNumber(preview.summary.new) }}
            </div>
          </div>
          <div class="px-3 py-2 rounded-md a-bg-fill-quaternary">
            <div class="text-xs a-color-text-tertiary">冲突 / 同名分组</div>
            <div class="text-base font-600 a-color-warning tabular-nums mt-0.5">
              {{ formatNumber(preview.summary.conflictGroups) }}
            </div>
          </div>
          <div class="px-3 py-2 rounded-md a-bg-fill-quaternary">
            <div class="text-xs a-color-text-tertiary">待人工决策行</div>
            <div
              class="text-base font-600 tabular-nums mt-0.5"
              :class="resolvedPendingCount > 0 ? 'a-color-error' : 'a-color-text'"
            >
              {{ formatNumber(resolvedPendingCount) }}
            </div>
          </div>
          <div class="px-3 py-2 rounded-md a-bg-fill-quaternary">
            <div class="text-xs a-color-text-tertiary">解析告警</div>
            <div class="text-base font-600 a-color-text tabular-nums mt-0.5">
              {{ formatNumber(preview.warnings.length) }}
            </div>
          </div>
        </div>

        <AAlert
          v-if="preview.batch.mode === 'replace'"
          type="warning"
          showIcon
          title="全量覆盖说明：未出现在本次导入中的旧歌，以及导入行选择「跳过」时命中的旧歌都会进入软删；如需保留旧歌不改，请选「沿用旧记录」。"
        />

        <AAlert v-if="preview.warnings.length > 0" type="info" showIcon :title="`本次解析包含 ${preview.warnings.length} 条提示`">
          <template #description>
            <ul class="pl-4 m-0 text-xs space-y-0.5 max-h-32 overflow-y-auto">
              <li v-for="(w, i) in preview.warnings" :key="i">{{ w }}</li>
            </ul>
          </template>
        </AAlert>
      </div>

      <!-- 站点配置同步选项（当 Excel 站点配置表或 starlwr 返回 configPatch 时显示） -->
      <div v-if="preview.configPatch" class="console-panel p-4 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div class="font-600 text-sm a-color-text">检测到可同步的站点配置</div>
            <div class="text-xs a-color-text-secondary">
              默认不修改站点配置；开启下方开关后将在同一事务中同步这些字段（不含 UID、别名与背景图）。
            </div>
          </div>
          <label class="inline-flex items-center gap-2 text-xs a-color-text cursor-pointer select-none">
            <ASwitch :checked="syncConfig" @change="(v: unknown) => (syncConfig = Boolean(v))" />
            <span>同步站点配置</span>
          </label>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-2 border-t a-border-border-secondary text-xs">
          <div
            v-for="(val, key) in preview.configPatch"
            :key="String(key)"
            class="px-2.5 py-1.5 rounded a-bg-fill-quaternary flex items-center justify-between gap-2"
          >
            <span class="a-color-text-tertiary shrink-0">{{ CONFIG_LABELS[String(key)] ?? key }}</span>
            <code class="truncate">{{ String(val) }}</code>
          </div>
        </div>
      </div>

      <!-- 筛选与快捷决策工具栏 -->
      <div class="console-panel overflow-hidden">
        <div class="px-4 py-3 border-b a-border-border-secondary flex flex-wrap items-center justify-between gap-3">
          <ASpace wrap :size="8">
            <ASegmented :value="filter" :options="filterOptions" @change="handleFilterChange" />
            <AInput
              v-model:value="searchQuery"
              placeholder="按歌名或歌手过滤分组..."
              class="w-56"
              allowClear
              @pressEnter="() => { page = 1; fetchPreview() }"
            >
              <template #prefix><SearchOutlined class="a-color-text-tertiary" /></template>
            </AInput>
            <AButton size="small" @click="() => { page = 1; fetchPreview() }">查询</AButton>
          </ASpace>

          <ASpace wrap :size="6">
            <AButton size="small" @click="applyBatchShortcut('recommended')">重置推荐值</AButton>
            <AButton size="small" @click="applyBatchShortcut('skip_pending')">待决行全部跳过</AButton>
            <AButton size="small" @click="applyBatchShortcut('new_pending')">待决行全部新增</AButton>
          </ASpace>
        </div>

        <!-- 分组列表 -->
        <div v-if="preview.groups.length === 0" class="p-8 text-center text-sm a-color-text-secondary">
          当前筛选条件下没有分组数据
        </div>

        <div v-else class="divide-y a-border-border-secondary">
          <div v-for="group in preview.groups" :key="group.normalizedTitle" class="p-4 space-y-3">
            <!-- 分组头 -->
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="font-600 text-sm a-color-text">{{ group.rows[0]?.raw.title ?? group.normalizedTitle }}</span>
                <ATag v-if="group.matches.length > 1" color="error" class="m-0!">
                  <template #icon><WarningOutlined /></template>
                  库内 1:N 同名（{{ group.matches.length }} 首，须手动选择）
                </ATag>
                <ATag v-else-if="group.matches.length === 1" color="warning" class="m-0!">库内已有同名</ATag>
                <ATag v-if="group.isBatchDuplicate" color="purple" class="m-0!">
                  批内重复（{{ group.rows.length }} 行）
                </ATag>
                <ATag v-if="!group.hasConflict" color="success" class="m-0!">全新歌曲</ATag>
              </div>
              <span class="text-xs a-color-text-tertiary font-mono">key: {{ group.normalizedTitle }}</span>
            </div>

            <!-- 库内已有同名歌曲列表 -->
            <div v-if="group.matches.length > 0" class="rounded-md border a-border-border-secondary a-bg-fill-quaternary p-2.5 space-y-1.5">
              <div class="text-xs font-600 a-color-text-tertiary">库内已有歌曲：</div>
              <div
                v-for="m in group.matches"
                :key="m.songId"
                class="text-xs flex flex-wrap items-center justify-between gap-2 px-2 py-1 rounded a-bg-container border a-border-border-secondary"
              >
                <div class="flex items-center gap-2 flex-wrap">
                  <code>#{{ m.songId }}</code>
                  <strong class="a-color-text">{{ m.title }}</strong>
                  <span class="a-color-text-secondary">{{ m.singer || '未知歌手' }}</span>
                  <ATag v-if="m.lang" class="m-0!">{{ m.lang }}</ATag>
                  <ATag v-if="m.genre" class="m-0!">{{ m.genre }}</ATag>
                  <ATag v-if="m.paid" color="gold" class="m-0!">{{ m.paid }}</ATag>
                </div>
                <span class="a-color-text-tertiary">来源：{{ m.source }}</span>
              </div>
            </div>

            <!-- 本批导入行及逐行决策 -->
            <div class="space-y-2">
              <div
                v-for="row in group.rows"
                :key="row.rowNo"
                class="rounded-md border p-3 space-y-2"
                :class="
                  getRowDecision(row).decision === 'pending'
                    ? 'border-[var(--ant-color-error-border)] a-bg-error-bg'
                    : 'a-border-border-secondary a-bg-container'
                "
              >
                <div class="flex flex-wrap items-center justify-between gap-3">
                  <div class="text-xs space-y-0.5 min-w-0">
                    <div class="flex items-center gap-2 flex-wrap">
                      <code class="tabular-nums">行 {{ row.rowNo }}</code>
                      <strong class="text-sm a-color-text">{{ row.raw.title }}</strong>
                      <span class="a-color-text-secondary">{{ row.raw.singer || '—' }}</span>
                      <ATag v-if="row.raw.lang" class="m-0!">{{ row.raw.lang }}</ATag>
                      <ATag v-if="row.raw.genre" class="m-0!">{{ row.raw.genre }}</ATag>
                      <ATag v-if="row.raw.paid" color="gold" class="m-0!">{{ row.raw.paid }}</ATag>
                    </div>
                    <div v-if="row.raw.video || row.raw.remark" class="a-color-text-tertiary truncate">
                      <span v-if="row.raw.video">歌切：{{ row.raw.video }}</span>
                      <span v-if="row.raw.video && row.raw.remark"> · </span>
                      <span v-if="row.raw.remark">备注：{{ row.raw.remark }}</span>
                    </div>
                  </div>

                  <ASpace wrap :size="8">
                    <ASelect
                      size="small"
                      class="w-36"
                      :value="getRowDecision(row).decision"
                      @change="(v: unknown) => setRowDecision(row, String(v) as DecisionChoice, group)"
                    >
                      <ASelectOption v-if="getRowDecision(row).decision === 'pending'" value="pending" disabled>
                        待决策（必选）
                      </ASelectOption>
                      <ASelectOption v-if="group.matches.length > 0" value="reuse">沿用旧记录</ASelectOption>
                      <ASelectOption v-if="preview.batch.mode === 'append'" value="add_anyway">
                        仍作为新歌新增
                      </ASelectOption>
                      <ASelectOption v-else value="force_new">作为新歌写入</ASelectOption>
                      <ASelectOption value="skip">跳过此行</ASelectOption>
                    </ASelect>

                    <ASelect
                      v-if="getRowDecision(row).decision === 'reuse' && group.matches.length > 1"
                      size="small"
                      class="w-48"
                      placeholder="选择沿用哪一首"
                      :value="getRowDecision(row).matchedSongId"
                      @change="(v: unknown) => setRowMatchId(row, Number(v))"
                    >
                      <ASelectOption v-for="m in group.matches" :key="m.songId" :value="m.songId">
                        #{{ m.songId }} {{ m.singer || '未知歌手' }} ({{ m.lang || '未填' }})
                      </ASelectOption>
                    </ASelect>
                  </ASpace>
                </div>

                <!-- 受保护字段差异与勾选覆盖 -->
                <div
                  v-if="activeProtectedDiffs(row).length > 0"
                  class="pt-2 border-t a-border-border-secondary text-xs space-y-1.5"
                >
                  <div class="inline-flex items-center gap-1.5 a-color-text-secondary">
                    <LockOutlined class="a-color-warning" />
                    <span>以下字段受保护（人工编辑或跨来源），默认保留原值；勾选后允许以导入值覆盖：</span>
                  </div>
                  <ACheckboxGroup
                    :value="getRowDecision(row).overrides"
                    @change="(vals: unknown) => setRowOverrides(row, vals)"
                  >
                    <div class="flex flex-wrap gap-x-4 gap-y-1.5">
                      <ACheckbox v-for="diff in activeProtectedDiffs(row)" :key="diff.field" :value="diff.field">
                        <span class="font-500">{{ FIELD_LABELS[diff.field] }}</span>：
                        <span class="a-color-text-tertiary line-through">{{ diff.currentValue || '空' }}</span>
                        →
                        <span class="a-color-primary">{{ diff.incomingValue }}</span>
                        <ATag class="ml-1 m-0! text-[10px]">
                          {{ diff.provenance === 'manual' ? '人工' : diff.provenance }}
                        </ATag>
                      </ACheckbox>
                    </div>
                  </ACheckboxGroup>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div v-if="preview.total > pageSize" class="px-4 py-3 border-t a-border-border-secondary flex justify-end">
          <APagination
            :current="page"
            :pageSize="pageSize"
            :total="preview.total"
            :showSizeChanger="false"
            @change="(p: number) => { page = p; fetchPreview() }"
          />
        </div>
      </div>
    </div>

    <!-- 全量覆盖二次确认弹窗 -->
    <AModal
      v-model:open="replaceConfirmOpen"
      title="确认执行全量覆盖导入"
      okText="确认覆盖并写入"
      cancelText="取消"
      :confirmLoading="applying"
      :okButtonProps="{ disabled: replaceConfirmInput.trim().toLowerCase() !== streamerId }"
      @ok="executeApply"
    >
      <div class="space-y-3 py-1 text-sm">
        <AAlert
          type="warning"
          showIcon
          title="全量覆盖会将未沿用的全部旧歌软删除，并记录 import_replaced 审计日志；写入后不会自动发布。"
        />
        <div>
          <p class="mb-1.5 a-color-text">请输入主播 id <code>{{ streamerId }}</code> 以确认：</p>
          <AInput v-model:value="replaceConfirmInput" :placeholder="`输入 ${streamerId}`" />
        </div>
      </div>
    </AModal>
  </ASpin>
</template>
