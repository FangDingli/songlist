<script setup lang="ts">
import { CheckCircleOutlined, CloseCircleOutlined, SearchOutlined, WarningOutlined } from '@antdv-next/icons'
import { App, type SegmentedProps } from 'antdv-next'
import { computed, reactive, ref, watch } from 'vue'
import { ApiError, eden, unwrap } from '../api/client'
import { loadStreamerDetail, syncStreamerRef } from '../stores/auth'
import { formatNumber } from '../utils/format'

type DecisionChoice = 'pending' | 'skip' | 'add_anyway' | 'reuse' | 'force_new'
type OneToOneAction = 'keep_existing' | 'replace_existing' | 'keep_both'
type PreviewConflictKind = 'none' | 'one_to_one' | 'multi' | 'batch_duplicate'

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
}

interface PreviewGroup {
  normalizedTitle: string
  conflictKind: PreviewConflictKind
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
    sourceType: 'excel' | 'starlwr' | '2some' | 'suki'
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
    oneToOneGroups: number
    pendingGroups: number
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

interface OneToOneOverride {
  action: OneToOneAction
  rowNo: number
  songId: number
}

interface MultiGroupState {
  confirmed: boolean
  keepSongIds: number[]
  keepRowNos: number[]
  allSongIds: number[]
  allRowNos: number[]
}

const SOURCE_LABELS: Record<string, string> = {
  manual: '手动添加',
  excel: 'Excel 导入',
  starlwr: 'songlist.cc',
  '2some': '2some.ren',
  suki: 'suki.live'
}

const ONE_TO_ONE_OPTIONS: Array<{ value: OneToOneAction; label: string; shortLabel: string }> = [
  { value: 'keep_existing', label: '保留已有，放弃本次新增', shortLabel: '保留已有' },
  { value: 'replace_existing', label: '保留本次新增，去掉已有', shortLabel: '用本次替换已有' },
  { value: 'keep_both', label: '两者都保留', shortLabel: '两者都保留' }
]

const CONFIG_LABELS: Record<string, string> = {
  title: '歌单标题',
  subtitle: '副标题',
  avatar: '头像地址',
  avatarManual: '固定使用该头像',
  theme: '主题色',
  themeForced: '固定原色',
  mobileCols: '手机端每行列数',
  orderTemplate: '点歌口令',
  liveroomId: '直播间号（仅管理员生效）'
}

const props = defineProps<{
  batchId: number
  streamerId: string
}>()

const emit = defineEmits<{
  applied: [
    result: {
      batchId: number
      stats: { added: number; updated: number; skipped: number; deleted: number }
      dataRev: number
    }
  ]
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

/** 1 对 1 重名的全局默认处理方式（跨分页生效） */
const defaultOneToOneAction = ref<OneToOneAction>('keep_existing')
/** 用户单独修改过的 1 对 1 重名分组（跨分页持久化） */
const oneToOneOverrides = reactive<Record<string, OneToOneOverride>>({})
/** 多首重名（1:N / N:1 / N:M）与批内重复分组的勾选状态（跨分页持久化） */
const multiStates = reactive<Record<string, MultiGroupState>>({})

const replaceConfirmOpen = ref(false)
const replaceConfirmInput = ref('')

const filterOptions = computed<SegmentedProps['options']>(() => [
  {
    label: `重名歌曲 (${preview.value?.summary.conflictGroups ?? 0})`,
    value: 'conflicts'
  },
  {
    label: `全部歌曲 (${preview.value?.summary.total ?? 0})`,
    value: 'all'
  }
])

const confirmedMultiCount = computed(() => Object.values(multiStates).filter(st => st.confirmed).length)

const unresolvedPendingGroups = computed(() => {
  if (!preview.value) return 0
  return Math.max(0, preview.value.summary.pendingGroups - confirmedMultiCount.value)
})

const hasCustomOneToOne = computed(() => Object.keys(oneToOneOverrides).length > 0)

function normText(v: string | null | undefined): string {
  return (v ?? '').trim()
}

function isSameSongContent(existing: PreviewMatch, incoming: PreviewRow['raw']): boolean {
  return (
    normText(existing.title) === normText(incoming.title) &&
    normText(existing.singer) === normText(incoming.singer) &&
    normText(existing.lang) === normText(incoming.lang) &&
    normText(existing.genre) === normText(incoming.genre) &&
    normText(existing.paid) === normText(incoming.paid) &&
    normText(existing.video) === normText(incoming.video) &&
    normText(existing.remark) === normText(incoming.remark)
  )
}

function isFieldDiff(existingVal: string | null | undefined, incomingVal: string | null | undefined): boolean {
  return normText(existingVal) !== normText(incomingVal)
}

function getOneToOneAction(group: PreviewGroup): OneToOneAction {
  return oneToOneOverrides[group.normalizedTitle]?.action ?? defaultOneToOneAction.value
}

function setOneToOneAction(group: PreviewGroup, action: OneToOneAction) {
  const row = group.rows[0]
  const match = group.matches[0]
  if (!row || !match) return
  oneToOneOverrides[group.normalizedTitle] = {
    action,
    rowNo: row.rowNo,
    songId: match.songId
  }
}

function applyGlobalOneToOne(action: OneToOneAction) {
  defaultOneToOneAction.value = action
  for (const key of Object.keys(oneToOneOverrides)) {
    delete oneToOneOverrides[key]
  }
  const label = ONE_TO_ONE_OPTIONS.find(o => o.value === action)?.label ?? ''
  message.info(`已将全部 1 对 1 重名歌曲设为「${label}」`)
}

function ensureMultiState(group: PreviewGroup): MultiGroupState {
  const existing = multiStates[group.normalizedTitle]
  if (existing) return existing

  const allSongIds = group.matches.map(m => m.songId)
  const allRowNos = group.rows.map(r => r.rowNo)
  const initial: MultiGroupState =
    group.conflictKind === 'batch_duplicate'
      ? {
          confirmed: false,
          keepSongIds: [],
          keepRowNos: allRowNos.slice(0, 1),
          allSongIds,
          allRowNos
        }
      : {
          confirmed: false,
          keepSongIds: [...allSongIds],
          keepRowNos: [],
          allSongIds,
          allRowNos
        }
  multiStates[group.normalizedTitle] = initial
  return initial
}

function getMultiState(group: PreviewGroup): MultiGroupState {
  return multiStates[group.normalizedTitle] ?? ensureMultiState(group)
}

function toggleMultiExisting(group: PreviewGroup, songId: number) {
  const st = ensureMultiState(group)
  const idx = st.keepSongIds.indexOf(songId)
  if (idx >= 0) {
    st.keepSongIds.splice(idx, 1)
  } else {
    st.keepSongIds.push(songId)
  }
  st.confirmed = true
}

function toggleMultiIncoming(group: PreviewGroup, rowNo: number) {
  const st = ensureMultiState(group)
  const idx = st.keepRowNos.indexOf(rowNo)
  if (idx >= 0) {
    st.keepRowNos.splice(idx, 1)
  } else {
    st.keepRowNos.push(rowNo)
  }
  st.confirmed = true
}

function applyMultiPreset(
  group: PreviewGroup,
  preset: 'keep_existing' | 'replace_existing' | 'keep_both' | 'first_only'
) {
  const st = ensureMultiState(group)
  if (preset === 'keep_existing') {
    st.keepSongIds = [...st.allSongIds]
    st.keepRowNos = []
  } else if (preset === 'replace_existing') {
    st.keepSongIds = []
    st.keepRowNos = [...st.allRowNos]
  } else if (preset === 'keep_both') {
    st.keepSongIds = [...st.allSongIds]
    st.keepRowNos = [...st.allRowNos]
  } else {
    st.keepSongIds = []
    st.keepRowNos = st.allRowNos.slice(0, 1)
  }
  st.confirmed = true
}

function formatMultiResultSummary(group: PreviewGroup): string {
  const st = getMultiState(group)
  const keptExisting = st.keepSongIds.length
  const removedExisting = st.allSongIds.length - keptExisting
  const keptIncoming = st.keepRowNos.length
  const totalKept = keptExisting + keptIncoming

  if (group.conflictKind === 'batch_duplicate') {
    return keptIncoming > 0 ? `已确认 · 将新增 ${keptIncoming} 首` : '已确认 · 全部放弃'
  }

  const details: string[] = []
  if (keptExisting > 0) details.push(`保留已有 ${keptExisting} 首`)
  if (keptIncoming > 0) details.push(`新增 ${keptIncoming} 首`)
  if (removedExisting > 0) details.push(`移除旧歌 ${removedExisting} 首`)
  return `已确认 · 共保留 ${totalKept} 首${details.length > 0 ? `（${details.join('，')}）` : ''}`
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
    // 无任何重名歌曲时自动切到全部视图，方便直接核对
    if (filter.value === 'conflicts' && res.summary.conflictGroups === 0 && !searchQuery.value.trim()) {
      filter.value = 'all'
      await fetchPreview()
      return
    }
    for (const g of preview.value.groups) {
      if (g.conflictKind === 'multi' || g.conflictKind === 'batch_duplicate') {
        ensureMultiState(g)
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

function buildApplyPayload() {
  const mode = preview.value?.batch.mode ?? 'append'
  const addDecision: 'add_anyway' | 'force_new' = mode === 'append' ? 'add_anyway' : 'force_new'
  const decisions: Array<{
    rowNo: number
    decision: 'skip' | 'add_anyway' | 'reuse' | 'force_new'
    matchedSongId?: number
  }> = []
  const keepSongIds: number[] = []
  const removeSongIds: number[] = []

  // 1 对 1 单独修改过的分组
  for (const ov of Object.values(oneToOneOverrides)) {
    if (ov.action === 'keep_existing') {
      decisions.push({ rowNo: ov.rowNo, decision: 'skip', matchedSongId: ov.songId })
      keepSongIds.push(ov.songId)
    } else if (ov.action === 'replace_existing') {
      decisions.push({ rowNo: ov.rowNo, decision: addDecision })
      removeSongIds.push(ov.songId)
    } else {
      decisions.push({ rowNo: ov.rowNo, decision: addDecision })
      keepSongIds.push(ov.songId)
    }
  }

  // 多首重名与批内重复分组
  for (const st of Object.values(multiStates)) {
    if (!st.confirmed) continue
    const keepRowSet = new Set(st.keepRowNos)
    const keepSongSet = new Set(st.keepSongIds)
    for (const rowNo of st.allRowNos) {
      decisions.push({
        rowNo,
        decision: keepRowSet.has(rowNo) ? addDecision : 'skip'
      })
    }
    for (const songId of st.allSongIds) {
      if (keepSongSet.has(songId)) {
        keepSongIds.push(songId)
      } else {
        removeSongIds.push(songId)
      }
    }
  }

  return {
    decisions,
    defaultOneToOneAction: defaultOneToOneAction.value,
    keepSongIds,
    removeSongIds,
    syncConfig: syncConfig.value
  }
}

function triggerApply() {
  if (!preview.value) return
  if (unresolvedPendingGroups.value > 0) {
    message.warning(`还有 ${unresolvedPendingGroups.value} 组多首重名歌曲尚未确认，请先勾选要保留的歌曲`)
    if (filter.value !== 'conflicts' || searchQuery.value.trim()) {
      filter.value = 'conflicts'
      searchQuery.value = ''
      page.value = 1
      void fetchPreview()
    }
    return
  }
  if (preview.value.batch.mode === 'replace') {
    replaceConfirmInput.value = ''
    replaceConfirmOpen.value = true
    return
  }
  void executeApply()
}

async function executeApply() {
  if (!preview.value) return
  if (preview.value.batch.mode === 'replace' && replaceConfirmInput.value.trim().toLowerCase() !== props.streamerId) {
    message.warning(`全部替换请输入主播标识「${props.streamerId}」确认`)
    return
  }

  applying.value = true
  try {
    const res = await unwrap(eden.api.imports({ batchId: String(props.batchId) }).apply.post(buildApplyPayload()))
    replaceConfirmOpen.value = false
    syncStreamerRef(props.streamerId, { dirty: true })
    await loadStreamerDetail(props.streamerId).catch(() => {})

    const parts: string[] = []
    if (res.stats.added > 0) parts.push(`新增 ${res.stats.added} 首`)
    if (res.stats.updated > 0) parts.push(`更新 ${res.stats.updated} 首`)
    if (res.stats.skipped > 0) parts.push(`跳过 ${res.stats.skipped} 首`)
    if (res.stats.deleted > 0) parts.push(`移除 ${res.stats.deleted} 首`)
    message.success(`导入完成：${parts.length > 0 ? parts.join('，') : '曲库无变动'}（尚未发布上线）`)
    emit('applied', res)
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '导入保存失败，请重试')
  } finally {
    applying.value = false
  }
}

async function handleCancel() {
  cancelling.value = true
  try {
    await unwrap(eden.api.imports({ batchId: String(props.batchId) }).delete())
    message.info('已取消本次导入')
    emit('cancelled')
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '取消失败')
  } finally {
    cancelling.value = false
  }
}

watch(
  () => props.batchId,
  () => {
    defaultOneToOneAction.value = 'keep_existing'
    for (const k of Object.keys(oneToOneOverrides)) delete oneToOneOverrides[k]
    for (const k of Object.keys(multiStates)) delete multiStates[k]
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
      <!-- 顶部预览摘要 -->
      <div class="console-panel p-4 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="font-600 text-sm a-color-text">导入核对预览</span>
            <ATag color="blue" class="m-0!">
              {{
                preview.batch.sourceType === 'excel'
                  ? 'Excel 表格'
                  : (SOURCE_LABELS[preview.batch.sourceType] ?? preview.batch.sourceType)
              }}
            </ATag>
            <ATag :color="preview.batch.mode === 'replace' ? 'warning' : 'success'" class="m-0!">
              {{ preview.batch.mode === 'replace' ? '全部替换' : '追加导入' }}
            </ATag>
          </div>

          <ASpace :size="8">
            <APopconfirm
              title="确定放弃本次导入吗？不会对现有歌单产生任何修改。"
              okText="放弃导入"
              cancelText="继续核对"
              @confirm="handleCancel"
            >
              <AButton :loading="cancelling">
                <template #icon><CloseCircleOutlined /></template>
                取消导入
              </AButton>
            </APopconfirm>

            <AButton type="primary" :loading="applying" @click="triggerApply">
              <template #icon><CheckCircleOutlined /></template>
              确认并导入
            </AButton>
          </ASpace>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 border-t a-border-border-secondary">
          <div class="px-3 py-2 rounded-md a-bg-fill-quaternary">
            <div class="text-xs a-color-text-tertiary">本次共读取</div>
            <div class="text-base font-600 a-color-text tabular-nums mt-0.5">
              {{ formatNumber(preview.summary.total) }} 首
            </div>
          </div>
          <div class="px-3 py-2 rounded-md a-bg-fill-quaternary">
            <div class="text-xs a-color-text-tertiary">无重名 · 直接新增</div>
            <div class="text-base font-600 a-color-success tabular-nums mt-0.5">
              {{ formatNumber(preview.summary.new) }} 首
            </div>
          </div>
          <div class="px-3 py-2 rounded-md a-bg-fill-quaternary">
            <div class="text-xs a-color-text-tertiary">重名歌曲</div>
            <div class="text-base font-600 a-color-warning tabular-nums mt-0.5">
              {{ formatNumber(preview.summary.conflictGroups) }} 组
            </div>
          </div>
          <div class="px-3 py-2 rounded-md a-bg-fill-quaternary">
            <div class="text-xs a-color-text-tertiary">待确认的多首重名</div>
            <div
              class="text-base font-600 tabular-nums mt-0.5"
              :class="unresolvedPendingGroups > 0 ? 'a-color-error' : 'a-color-success'"
            >
              {{ unresolvedPendingGroups > 0 ? `${formatNumber(unresolvedPendingGroups)} 组` : '已全部确认' }}
            </div>
          </div>
        </div>

        <AAlert
          v-if="preview.batch.mode === 'replace'"
          type="warning"
          showIcon
          title="全部替换提示：本次导入列表中未出现的旧歌曲将被移除（移除后仍可在「歌曲管理 → 显示已删除」或「歌曲备份」中找回）；下方重名歌曲中选择保留的旧歌不会被移除。"
        />

        <AAlert
          v-if="preview.warnings.length > 0"
          type="info"
          showIcon
          :title="`以下 ${preview.warnings.length} 条提醒请留意`"
        >
          <template #description>
            <ul class="pl-4 m-0 text-xs space-y-0.5 max-h-32 overflow-y-auto">
              <li v-for="(w, i) in preview.warnings" :key="i">{{ w }}</li>
            </ul>
          </template>
        </AAlert>
      </div>

      <!-- 外部站点（如 songlist.cc）可选同步的基础信息 -->
      <div v-if="preview.configPatch" class="console-panel p-4 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div class="font-600 text-sm a-color-text">检测到外部歌单的基础信息</div>
            <div class="text-xs a-color-text-secondary">
              默认只导入歌曲、不修改站点配置；如需一并更新以下信息，可打开右侧开关。
            </div>
          </div>
          <label class="inline-flex items-center gap-2 text-xs a-color-text cursor-pointer select-none">
            <ASwitch :checked="syncConfig" @change="(v: unknown) => (syncConfig = Boolean(v))" />
            <span>一并更新站点配置</span>
          </label>
        </div>

        <div
          class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-2 border-t a-border-border-secondary text-xs"
        >
          <div
            v-for="(val, key) in preview.configPatch"
            :key="String(key)"
            class="px-2.5 py-1.5 rounded a-bg-fill-quaternary flex items-center justify-between gap-2"
          >
            <span class="a-color-text-tertiary shrink-0">{{ CONFIG_LABELS[String(key)] ?? key }}</span>
            <span class="truncate a-color-text">{{ String(val) }}</span>
          </div>
        </div>
      </div>

      <!-- 筛选与批量处理栏 -->
      <div class="console-panel overflow-hidden">
        <div class="px-4 py-3 border-b a-border-border-secondary flex flex-wrap items-center justify-between gap-3">
          <ASpace wrap :size="8">
            <ASegmented :value="filter" :options="filterOptions" @change="handleFilterChange" />
            <AInput
              v-model:value="searchQuery"
              placeholder="搜索歌名或歌手..."
              class="w-52"
              @pressEnter="
                () => {
                  page = 1
                  fetchPreview()
                }
              "
            >
              <template #prefix><SearchOutlined class="a-color-text-tertiary" /></template>
            </AInput>
            <AButton
              size="small"
              @click="
                () => {
                  page = 1
                  fetchPreview()
                }
              "
            >
              搜索
            </AButton>
          </ASpace>

          <div v-if="preview.summary.oneToOneGroups > 0" class="flex flex-wrap items-center gap-1.5">
            <span class="text-xs a-color-text-secondary">1 对 1 重名统一设为：</span>
            <AButton
              v-for="opt in ONE_TO_ONE_OPTIONS"
              :key="opt.value"
              size="small"
              :autoInsertSpace="false"
              :color="!hasCustomOneToOne && defaultOneToOneAction === opt.value ? 'primary' : 'default'"
              :variant="!hasCustomOneToOne && defaultOneToOneAction === opt.value ? 'solid' : 'outlined'"
              @click="applyGlobalOneToOne(opt.value)"
            >
              {{ opt.shortLabel }}
            </AButton>
          </div>
        </div>

        <!-- 列表为空 -->
        <div v-if="preview.groups.length === 0" class="p-8 text-center text-sm a-color-text-secondary">
          当前筛选下没有歌曲
        </div>

        <!-- 分组列表 -->
        <div v-else class="divide-y a-border-border-secondary">
          <div v-for="group in preview.groups" :key="group.normalizedTitle" class="p-4">
            <!-- 情况 1：无重名，直接新增（仅在「全部歌曲」视图展示） -->
            <div v-if="group.conflictKind === 'none'" class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2 flex-wrap text-xs">
                <ATag color="success" class="m-0!">直接新增</ATag>
                <strong class="text-sm a-color-text">{{ group.rows[0]!.raw.title }}</strong>
                <span class="a-color-text-secondary">{{ group.rows[0]!.raw.singer || '未填歌手' }}</span>
                <ATag v-if="group.rows[0]!.raw.lang" class="m-0!">{{ group.rows[0]!.raw.lang }}</ATag>
                <ATag v-if="group.rows[0]!.raw.genre" class="m-0!">{{ group.rows[0]!.raw.genre }}</ATag>
                <ATag v-if="group.rows[0]!.raw.paid" color="gold" class="m-0!">{{ group.rows[0]!.raw.paid }}</ATag>
                <span v-if="group.rows[0]!.raw.remark" class="a-color-text-tertiary">
                  备注：{{ group.rows[0]!.raw.remark }}
                </span>
              </div>
              <span class="text-xs a-color-text-tertiary tabular-nums">第 {{ group.rows[0]!.rowNo }} 行</span>
            </div>

            <!-- 情况 2：1 对 1 重名（曲库 1 首 vs 本次 1 首） -->
            <div v-else-if="group.conflictKind === 'one_to_one'" class="space-y-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex items-center gap-2 flex-wrap">
                  <span class="font-600 text-sm a-color-text">{{ group.rows[0]!.raw.title }}</span>
                  <ATag color="warning" class="m-0!">歌单里已有同名歌曲</ATag>
                  <ATag v-if="isSameSongContent(group.matches[0]!, group.rows[0]!.raw)" class="m-0!">内容完全一致</ATag>
                  <ATag v-else color="blue" class="m-0!">信息有变化</ATag>
                </div>
              </div>

              <!-- 两侧对比卡片 -->
              <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                <!-- 曲库已有 -->
                <div
                  class="rounded-md border p-3 text-xs space-y-1.5 transition-opacity"
                  :class="
                    getOneToOneAction(group) === 'replace_existing'
                      ? 'a-border-border-secondary a-bg-fill-quaternary opacity-65'
                      : 'a-border-border a-bg-container'
                  "
                >
                  <div class="flex items-center justify-between gap-2">
                    <span class="font-600 a-color-text-secondary">
                      曲库已有
                      <span class="font-400 a-color-text-tertiary">
                        （{{ SOURCE_LABELS[group.matches[0]!.source] ?? group.matches[0]!.source }}）
                      </span>
                    </span>
                    <ATag v-if="getOneToOneAction(group) === 'replace_existing'" color="error" class="m-0!">
                      将被移除
                    </ATag>
                    <ATag v-else color="success" class="m-0!">保留</ATag>
                  </div>
                  <div class="flex items-center gap-2 flex-wrap">
                    <strong class="text-sm a-color-text">{{ group.matches[0]!.title }}</strong>
                    <span class="a-color-text-secondary">{{ group.matches[0]!.singer || '未填歌手' }}</span>
                    <ATag v-if="group.matches[0]!.lang" class="m-0!">{{ group.matches[0]!.lang }}</ATag>
                    <ATag v-if="group.matches[0]!.genre" class="m-0!">{{ group.matches[0]!.genre }}</ATag>
                    <ATag v-if="group.matches[0]!.paid" color="gold" class="m-0!">{{ group.matches[0]!.paid }}</ATag>
                  </div>
                  <div
                    v-if="group.matches[0]!.video || group.matches[0]!.remark"
                    class="a-color-text-tertiary break-all"
                  >
                    <span v-if="group.matches[0]!.video">歌切：{{ group.matches[0]!.video }}</span>
                    <span v-if="group.matches[0]!.video && group.matches[0]!.remark">·</span>
                    <span v-if="group.matches[0]!.remark">备注：{{ group.matches[0]!.remark }}</span>
                  </div>
                </div>

                <!-- 本次导入 -->
                <div
                  class="rounded-md border p-3 text-xs space-y-1.5 transition-opacity"
                  :class="
                    getOneToOneAction(group) === 'keep_existing'
                      ? 'a-border-border-secondary a-bg-fill-quaternary opacity-65'
                      : 'a-border-primary-border a-bg-primary-bg'
                  "
                >
                  <div class="flex items-center justify-between gap-2">
                    <span class="font-600 a-color-text-secondary">
                      本次导入
                      <span class="font-400 a-color-text-tertiary">（第 {{ group.rows[0]!.rowNo }} 行）</span>
                    </span>
                    <ATag v-if="getOneToOneAction(group) === 'keep_existing'" class="m-0!">放弃</ATag>
                    <ATag v-else color="blue" class="m-0!">将新增</ATag>
                  </div>
                  <div class="flex items-center gap-2 flex-wrap">
                    <strong
                      class="text-sm"
                      :class="
                        isFieldDiff(group.matches[0]!.title, group.rows[0]!.raw.title)
                          ? 'a-color-primary'
                          : 'a-color-text'
                      "
                    >
                      {{ group.rows[0]!.raw.title }}
                    </strong>
                    <span
                      :class="
                        isFieldDiff(group.matches[0]!.singer, group.rows[0]!.raw.singer)
                          ? 'a-color-primary font-500'
                          : 'a-color-text-secondary'
                      "
                    >
                      {{ group.rows[0]!.raw.singer || '未填歌手' }}
                    </span>
                    <ATag
                      v-if="group.rows[0]!.raw.lang"
                      :color="isFieldDiff(group.matches[0]!.lang, group.rows[0]!.raw.lang) ? 'blue' : undefined"
                      class="m-0!"
                    >
                      {{ group.rows[0]!.raw.lang }}
                    </ATag>
                    <ATag
                      v-if="group.rows[0]!.raw.genre"
                      :color="isFieldDiff(group.matches[0]!.genre, group.rows[0]!.raw.genre) ? 'blue' : undefined"
                      class="m-0!"
                    >
                      {{ group.rows[0]!.raw.genre }}
                    </ATag>
                    <ATag v-if="group.rows[0]!.raw.paid" color="gold" class="m-0!">
                      {{ group.rows[0]!.raw.paid }}
                    </ATag>
                  </div>
                  <div
                    v-if="group.rows[0]!.raw.video || group.rows[0]!.raw.remark"
                    class="break-all"
                    :class="
                      isFieldDiff(group.matches[0]!.video, group.rows[0]!.raw.video) ||
                      isFieldDiff(group.matches[0]!.remark, group.rows[0]!.raw.remark)
                        ? 'a-color-primary'
                        : 'a-color-text-tertiary'
                    "
                  >
                    <span v-if="group.rows[0]!.raw.video">歌切：{{ group.rows[0]!.raw.video }}</span>
                    <span v-if="group.rows[0]!.raw.video && group.rows[0]!.raw.remark">·</span>
                    <span v-if="group.rows[0]!.raw.remark">备注：{{ group.rows[0]!.raw.remark }}</span>
                  </div>
                </div>
              </div>

              <!-- 三选一操作条 -->
              <div class="flex flex-wrap items-center gap-2">
                <span class="text-xs a-color-text-tertiary">处理方式：</span>
                <AButton
                  v-for="opt in ONE_TO_ONE_OPTIONS"
                  :key="opt.value"
                  size="small"
                  :autoInsertSpace="false"
                  :color="getOneToOneAction(group) === opt.value ? 'primary' : 'default'"
                  :variant="getOneToOneAction(group) === opt.value ? 'solid' : 'outlined'"
                  @click="setOneToOneAction(group, opt.value)"
                >
                  {{ opt.label }}
                </AButton>
              </div>
            </div>

            <!-- 情况 3：多首重名（1 对多 / 多对一 / 多对多） -->
            <div
              v-else-if="group.conflictKind === 'multi'"
              class="rounded-md border p-3.5 space-y-3"
              :class="
                getMultiState(group).confirmed
                  ? 'a-border-border-secondary a-bg-container'
                  : 'border-[var(--ant-color-warning-border)] a-bg-warning-bg'
              "
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex items-center gap-2 flex-wrap">
                  <span class="font-600 text-sm a-color-text">{{ group.rows[0]!.raw.title }}</span>
                  <ATag color="orange" class="m-0!">
                    <template #icon><WarningOutlined /></template>
                    多首重名（已有 {{ group.matches.length }} 首 · 本次 {{ group.rows.length }} 首）
                  </ATag>
                </div>

                <ATag v-if="!getMultiState(group).confirmed" color="error" class="m-0!">请确认要保留哪些歌曲</ATag>
                <ATag v-else color="success" class="m-0!">
                  {{ formatMultiResultSummary(group) }}
                </ATag>
              </div>

              <!-- 快捷选择 -->
              <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
                <ASpace wrap :size="6">
                  <span class="a-color-text-secondary">快捷选择：</span>
                  <AButton size="small" @click="applyMultiPreset(group, 'keep_existing')">只保留已有</AButton>
                  <AButton size="small" @click="applyMultiPreset(group, 'replace_existing')">只保留本次</AButton>
                  <AButton size="small" @click="applyMultiPreset(group, 'keep_both')">全部保留</AButton>
                </ASpace>
                <span class="a-color-text-tertiary">也可直接在下方逐首勾选（勾选 = 保留，取消 = 移除或放弃）</span>
              </div>

              <!-- 两侧自由勾选列表 -->
              <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                <!-- 曲库已有列表 -->
                <div class="space-y-1.5">
                  <div class="text-xs font-600 a-color-text-secondary">曲库已有（{{ group.matches.length }} 首）</div>
                  <div
                    v-for="m in group.matches"
                    :key="m.songId"
                    role="button"
                    tabindex="0"
                    class="rounded-md border px-3 py-2 text-xs flex items-start justify-between gap-2 cursor-pointer transition-colors"
                    :class="
                      getMultiState(group).keepSongIds.includes(m.songId)
                        ? 'a-border-border a-bg-container'
                        : 'a-border-border-secondary a-bg-fill-quaternary opacity-65'
                    "
                    @click="toggleMultiExisting(group, m.songId)"
                    @keydown.enter.prevent="toggleMultiExisting(group, m.songId)"
                  >
                    <div class="flex items-start gap-2 min-w-0">
                      <ACheckbox
                        :checked="getMultiState(group).keepSongIds.includes(m.songId)"
                        class="mt-0.5 shrink-0"
                        @click.stop
                        @change="() => toggleMultiExisting(group, m.songId)"
                      />
                      <div class="min-w-0 space-y-0.5">
                        <div class="flex items-center gap-1.5 flex-wrap">
                          <strong class="a-color-text">{{ m.title }}</strong>
                          <span class="a-color-text-secondary">{{ m.singer || '未填歌手' }}</span>
                          <ATag v-if="m.lang" class="m-0!">{{ m.lang }}</ATag>
                          <ATag v-if="m.genre" class="m-0!">{{ m.genre }}</ATag>
                          <ATag v-if="m.paid" color="gold" class="m-0!">{{ m.paid }}</ATag>
                        </div>
                        <div v-if="m.remark || m.video" class="a-color-text-tertiary truncate">
                          <span v-if="m.video">歌切：{{ m.video }}</span>
                          <span v-if="m.video && m.remark">·</span>
                          <span v-if="m.remark">备注：{{ m.remark }}</span>
                        </div>
                      </div>
                    </div>
                    <ATag
                      :color="getMultiState(group).keepSongIds.includes(m.songId) ? 'success' : 'error'"
                      class="m-0! shrink-0"
                    >
                      {{ getMultiState(group).keepSongIds.includes(m.songId) ? '保留' : '将被移除' }}
                    </ATag>
                  </div>
                </div>

                <!-- 本次导入列表 -->
                <div class="space-y-1.5">
                  <div class="text-xs font-600 a-color-text-secondary">本次导入（{{ group.rows.length }} 首）</div>
                  <div
                    v-for="row in group.rows"
                    :key="row.rowNo"
                    role="button"
                    tabindex="0"
                    class="rounded-md border px-3 py-2 text-xs flex items-start justify-between gap-2 cursor-pointer transition-colors"
                    :class="
                      getMultiState(group).keepRowNos.includes(row.rowNo)
                        ? 'a-border-primary-border a-bg-primary-bg'
                        : 'a-border-border-secondary a-bg-fill-quaternary opacity-65'
                    "
                    @click="toggleMultiIncoming(group, row.rowNo)"
                    @keydown.enter.prevent="toggleMultiIncoming(group, row.rowNo)"
                  >
                    <div class="flex items-start gap-2 min-w-0">
                      <ACheckbox
                        :checked="getMultiState(group).keepRowNos.includes(row.rowNo)"
                        class="mt-0.5 shrink-0"
                        @click.stop
                        @change="() => toggleMultiIncoming(group, row.rowNo)"
                      />
                      <div class="min-w-0 space-y-0.5">
                        <div class="flex items-center gap-1.5 flex-wrap">
                          <span class="a-color-text-tertiary tabular-nums">第 {{ row.rowNo }} 行</span>
                          <strong class="a-color-text">{{ row.raw.title }}</strong>
                          <span class="a-color-text-secondary">{{ row.raw.singer || '未填歌手' }}</span>
                          <ATag v-if="row.raw.lang" class="m-0!">{{ row.raw.lang }}</ATag>
                          <ATag v-if="row.raw.genre" class="m-0!">{{ row.raw.genre }}</ATag>
                          <ATag v-if="row.raw.paid" color="gold" class="m-0!">{{ row.raw.paid }}</ATag>
                        </div>
                        <div v-if="row.raw.remark || row.raw.video" class="a-color-text-tertiary truncate">
                          <span v-if="row.raw.video">歌切：{{ row.raw.video }}</span>
                          <span v-if="row.raw.video && row.raw.remark">·</span>
                          <span v-if="row.raw.remark">备注：{{ row.raw.remark }}</span>
                        </div>
                      </div>
                    </div>
                    <ATag
                      :color="getMultiState(group).keepRowNos.includes(row.rowNo) ? 'blue' : undefined"
                      class="m-0! shrink-0"
                    >
                      {{ getMultiState(group).keepRowNos.includes(row.rowNo) ? '将新增' : '放弃' }}
                    </ATag>
                  </div>
                </div>
              </div>

              <div
                v-if="
                  getMultiState(group).confirmed &&
                  getMultiState(group).keepSongIds.length + getMultiState(group).keepRowNos.length === 0
                "
                class="text-xs a-color-warning"
              >
                提示：当前未勾选任何歌曲，导入后这组歌曲将不会保留在歌单中。
              </div>
            </div>

            <!-- 情况 4：仅本次导入列表内重复（曲库无同名，但上传列表写了多行） -->
            <div
              v-else
              class="rounded-md border p-3.5 space-y-3"
              :class="
                getMultiState(group).confirmed
                  ? 'a-border-border-secondary a-bg-container'
                  : 'border-[var(--ant-color-warning-border)] a-bg-warning-bg'
              "
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex items-center gap-2 flex-wrap">
                  <span class="font-600 text-sm a-color-text">{{ group.rows[0]!.raw.title }}</span>
                  <ATag color="purple" class="m-0!">本次表格内有 {{ group.rows.length }} 条重复</ATag>
                </div>

                <ATag v-if="!getMultiState(group).confirmed" color="error" class="m-0!">请确认保留哪几条</ATag>
                <ATag v-else color="success" class="m-0!">
                  {{ formatMultiResultSummary(group) }}
                </ATag>
              </div>

              <div class="flex flex-wrap items-center gap-2 text-xs">
                <span class="a-color-text-secondary">快捷选择：</span>
                <AButton size="small" @click="applyMultiPreset(group, 'first_only')">只保留第 1 条</AButton>
                <AButton size="small" @click="applyMultiPreset(group, 'keep_both')">全部保留</AButton>
              </div>

              <div class="space-y-1.5">
                <div
                  v-for="row in group.rows"
                  :key="row.rowNo"
                  role="button"
                  tabindex="0"
                  class="rounded-md border px-3 py-2 text-xs flex items-start justify-between gap-2 cursor-pointer transition-colors"
                  :class="
                    getMultiState(group).keepRowNos.includes(row.rowNo)
                      ? 'a-border-primary-border a-bg-primary-bg'
                      : 'a-border-border-secondary a-bg-fill-quaternary opacity-65'
                  "
                  @click="toggleMultiIncoming(group, row.rowNo)"
                  @keydown.enter.prevent="toggleMultiIncoming(group, row.rowNo)"
                >
                  <div class="flex items-start gap-2 min-w-0">
                    <ACheckbox
                      :checked="getMultiState(group).keepRowNos.includes(row.rowNo)"
                      class="mt-0.5 shrink-0"
                      @click.stop
                      @change="() => toggleMultiIncoming(group, row.rowNo)"
                    />
                    <div class="min-w-0 space-y-0.5">
                      <div class="flex items-center gap-1.5 flex-wrap">
                        <span class="a-color-text-tertiary tabular-nums">第 {{ row.rowNo }} 行</span>
                        <strong class="a-color-text">{{ row.raw.title }}</strong>
                        <span class="a-color-text-secondary">{{ row.raw.singer || '未填歌手' }}</span>
                        <ATag v-if="row.raw.lang" class="m-0!">{{ row.raw.lang }}</ATag>
                        <ATag v-if="row.raw.genre" class="m-0!">{{ row.raw.genre }}</ATag>
                        <ATag v-if="row.raw.paid" color="gold" class="m-0!">{{ row.raw.paid }}</ATag>
                      </div>
                      <div v-if="row.raw.remark || row.raw.video" class="a-color-text-tertiary truncate">
                        <span v-if="row.raw.video">歌切：{{ row.raw.video }}</span>
                        <span v-if="row.raw.video && row.raw.remark">·</span>
                        <span v-if="row.raw.remark">备注：{{ row.raw.remark }}</span>
                      </div>
                    </div>
                  </div>
                  <ATag
                    :color="getMultiState(group).keepRowNos.includes(row.rowNo) ? 'blue' : undefined"
                    class="m-0! shrink-0"
                  >
                    {{ getMultiState(group).keepRowNos.includes(row.rowNo) ? '将新增' : '放弃' }}
                  </ATag>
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
            @change="
              (p: number) => {
                page = p
                fetchPreview()
              }
            "
          />
        </div>
      </div>
    </div>

    <!-- 全部替换二次确认弹窗 -->
    <AModal
      v-model:open="replaceConfirmOpen"
      title="确认全部替换歌单"
      okText="确认替换并导入"
      cancelText="取消"
      :confirmLoading="applying"
      :okButtonProps="{ disabled: replaceConfirmInput.trim().toLowerCase() !== streamerId }"
      @ok="executeApply"
    >
      <div class="space-y-3 py-1 text-sm">
        <AAlert
          type="warning"
          showIcon
          title="全部替换会移除本次导入列表中未包含的旧歌曲（移除后仍可在「显示已删除」或「歌曲备份」中找回），保存后不会自动发布上线。"
        />
        <div>
          <p class="mb-1.5 a-color-text">
            请输入主播标识
            <code>{{ streamerId }}</code>
            以确认：
          </p>
          <AInput v-model:value="replaceConfirmInput" :placeholder="`输入 ${streamerId}`" />
        </div>
      </div>
    </AModal>
  </ASpin>
</template>
