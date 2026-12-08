<script setup lang="ts">
import {
  CloudDownloadOutlined,
  CustomerServiceOutlined,
  DownloadOutlined,
  FileExcelOutlined,
  InboxOutlined,
  ReloadOutlined,
  UploadOutlined
} from '@antdv-next/icons'
import { App, type TableColumnsType, type UploadFile } from 'antdv-next'
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ApiError, downloadAuthenticatedFile, eden, unwrap, uploadFormData } from '../api/client'
import ImportPreviewPanel from '../components/ImportPreviewPanel.vue'
import ImportSourcesPanel from '../components/ImportSourcesPanel.vue'
import PublishButton from '../components/PublishButton.vue'
import RelativeTime from '../components/RelativeTime.vue'
import { formatDateTime } from '../utils/format'

interface BatchHistoryItem {
  id: number
  streamerId: string
  sourceType: 'excel' | 'starlwr' | '2some'
  sourceId: number | null
  mode: 'append' | 'replace'
  status: 'parsed' | 'previewed' | 'applied' | 'cancelled' | 'expired'
  stats: { added: number; updated: number; skipped: number; deleted: number } | null
  createdAt: string
  appliedAt: string | null
  expiresAt: string | null
}

const SOURCE_LABELS: Record<string, string> = {
  excel: 'Excel',
  starlwr: 'songlist.cc',
  '2some': '2some'
}

const STATUS_META: Record<BatchHistoryItem['status'], { label: string; color: string }> = {
  parsed: { label: '已解析', color: 'processing' },
  previewed: { label: '待预览确认', color: 'blue' },
  applied: { label: '已应用', color: 'success' },
  cancelled: { label: '已取消', color: 'default' },
  expired: { label: '已过期', color: 'warning' }
}

const { message } = App.useApp()
const route = useRoute()
const router = useRouter()
const streamerId = computed(() => String(route.params.id ?? '').toLowerCase())

const mode = ref<'append' | 'replace'>('append')
const sourceTab = ref<'excel' | 'remote'>('excel')
const selectedFile = ref<File | null>(null)
const fileList = ref<UploadFile[]>([])
const uploadingExcel = ref(false)
const downloadingTpl = ref(false)

const activeBatchId = ref<number | null>(null)
const lastApplied = ref<{
  batchId: number
  stats: { added: number; updated: number; skipped: number; deleted: number }
  dataRev: number
} | null>(null)

const historyLoading = ref(false)
const historyItems = ref<BatchHistoryItem[]>([])
const historyTotal = ref(0)
const historyPage = ref(1)
const historyPageSize = ref(10)

const currentStep = computed(() => {
  if (activeBatchId.value !== null) return 1
  if (lastApplied.value !== null) return 2
  return 0
})

const historyColumns: TableColumnsType<BatchHistoryItem> = [
  { title: '批次', key: 'id', width: 76 },
  { title: '来源', key: 'sourceType', width: 112 },
  { title: '模式', key: 'mode', width: 96 },
  { title: '状态', key: 'status', width: 116 },
  { title: '变更统计', key: 'stats', width: 250 },
  { title: '创建时间', key: 'createdAt', width: 170 },
  { title: '操作', key: 'actions', width: 140, fixed: 'end' }
]

async function fetchHistory() {
  if (!streamerId.value) return
  historyLoading.value = true
  try {
    const res = await unwrap(
      eden.api.streamers({ id: streamerId.value }).imports.get({
        query: { page: historyPage.value, pageSize: historyPageSize.value }
      })
    )
    historyItems.value = res.items as BatchHistoryItem[]
    historyTotal.value = res.total
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '加载导入历史失败')
  } finally {
    historyLoading.value = false
  }
}

function beforeExcelUpload(file: UploadFile) {
  const raw = (file as unknown as { originFileObj?: File }).originFileObj ?? (file as unknown as File)
  if (!file.name.toLowerCase().endsWith('.xlsx')) {
    message.error('仅支持 .xlsx 格式的 Excel 文件')
    return false
  }
  if (raw.size > 5 * 1024 * 1024) {
    message.error('Excel 文件大小不能超过 5MB')
    return false
  }
  selectedFile.value = raw
  fileList.value = [file]
  return false
}

function handleRemoveExcel() {
  selectedFile.value = null
  fileList.value = []
}

async function handleDownloadTemplate() {
  downloadingTpl.value = true
  try {
    await downloadAuthenticatedFile('/api/templates/songlist.xlsx', 'songlist.xlsx')
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '下载模板失败')
  } finally {
    downloadingTpl.value = false
  }
}

async function handleUploadExcel() {
  if (!selectedFile.value) {
    message.warning('请先选择 .xlsx 文件')
    return
  }
  uploadingExcel.value = true
  try {
    const form = new FormData()
    form.append('file', selectedFile.value)
    form.append('mode', mode.value)
    const res = await uploadFormData<{ batchId: number; summary: { total: number } }>(
      `/api/streamers/${encodeURIComponent(streamerId.value)}/imports/excel`,
      form
    )
    selectedFile.value = null
    fileList.value = []
    lastApplied.value = null
    activeBatchId.value = res.batchId
    message.success(`已解析 ${res.summary.total} 首歌曲，请确认差异预览`)
    await fetchHistory()
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '解析 Excel 失败')
  } finally {
    uploadingExcel.value = false
  }
}

function handleBatchCreated(batchId: number) {
  lastApplied.value = null
  activeBatchId.value = batchId
  void fetchHistory()
}

function handleApplied(res: {
  batchId: number
  stats: { added: number; updated: number; skipped: number; deleted: number }
  dataRev: number
}) {
  activeBatchId.value = null
  lastApplied.value = res
  void fetchHistory()
}

function handleCancelled() {
  activeBatchId.value = null
  void fetchHistory()
}

async function cancelHistoryBatch(batchId: number) {
  try {
    await unwrap(eden.api.imports({ batchId: String(batchId) }).delete())
    if (activeBatchId.value === batchId) activeBatchId.value = null
    message.info(`已取消批次 #${batchId}`)
    await fetchHistory()
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '取消批次失败')
  }
}

function handleModeChange(val: unknown) {
  mode.value = val === 'replace' ? 'replace' : 'append'
}

function handleSourceTabChange(val: unknown) {
  sourceTab.value = val === 'remote' ? 'remote' : 'excel'
}

watch(streamerId, () => {
  activeBatchId.value = null
  lastApplied.value = null
  selectedFile.value = null
  fileList.value = []
  historyPage.value = 1
  fetchHistory()
})

onMounted(() => {
  fetchHistory()
})
</script>

<template>
  <div class="space-y-5 max-w-1200px">
    <!-- 页面标题 -->
    <div class="flex flex-wrap items-end justify-between gap-4">
      <div>
        <div class="console-eyebrow">IMPORT WIZARD · /{{ streamerId }}</div>
        <h1 class="text-xl font-600 a-color-text m-0 mt-1">导入歌单</h1>
        <p class="text-xs a-color-text-secondary mt-1 mb-0">
          支持 Excel 模板与外部站点（songlist.cc / 2some）同步，所有导入均先进入差异预览与冲突决策，再单事务写入。
        </p>
      </div>

      <AButton @click="router.push(`/streamers/${streamerId}/songs`)">
        <template #icon><CustomerServiceOutlined /></template>
        返回歌曲管理
      </AButton>
    </div>

    <!-- 步骤指示条 -->
    <div class="console-panel px-5 py-3.5">
      <ASteps
        :current="currentStep"
        size="small"
        :items="[
          { title: '选择来源与模式', description: 'Excel 或外部站点' },
          { title: '差异预览与决策', description: '1:N 同名确认与字段保护' },
          { title: '应用完成', description: '核对后手动发布上线' }
        ]"
      />
    </div>

    <!-- 完成态横幅 -->
    <AAlert
      v-if="lastApplied && activeBatchId === null"
      type="success"
      showIcon
      :title="`批次 #${lastApplied.batchId} 已成功写入数据库（尚未自动发布）`"
      :description="`新增 ${lastApplied.stats.added} 首 · 更新 ${lastApplied.stats.updated} 首 · 跳过 ${lastApplied.stats.skipped} 首 · 软删 ${lastApplied.stats.deleted} 首。`"
    >
      <template #action>
        <ASpace :size="8">
          <AButton size="small" @click="router.push(`/streamers/${streamerId}/songs`)">查看歌曲</AButton>
          <PublishButton :streamerId="streamerId" dirty size="small" label="立即发布上线" />
        </ASpace>
      </template>
    </AAlert>

    <!-- Step 2：预览与决策面板 -->
    <ImportPreviewPanel
      v-if="activeBatchId !== null"
      :batchId="activeBatchId"
      :streamerId="streamerId"
      @applied="handleApplied"
      @cancelled="handleCancelled"
    />

    <!-- Step 1：来源与模式配置 -->
    <section v-else class="console-panel p-5 space-y-5">
      <!-- 导入模式 -->
      <div class="space-y-2">
        <div class="text-sm font-600 a-color-text">1. 选择导入模式</div>
        <ARadioGroup :value="mode" @change="e => handleModeChange(e.target.value)">
          <ARadio value="append">追加导入（保留现有曲库，仅新增或更新同名歌曲）</ARadio>
          <ARadio value="replace">全量覆盖（以本次导入集为最终歌单，未沿用旧歌软删）</ARadio>
        </ARadioGroup>
      </div>

      <!-- 来源选择 -->
      <div class="space-y-3 pt-4 border-t a-border-border-secondary">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="text-sm font-600 a-color-text">2. 选择导入来源</div>
          <ASegmented
            :value="sourceTab"
            :options="[
              { label: 'Excel 上传 (.xlsx)', value: 'excel' },
              { label: '外部歌单同步 (songlist.cc / 2some)', value: 'remote' }
            ]"
            @change="handleSourceTabChange"
          />
        </div>

        <!-- Excel 上传区 -->
        <div v-if="sourceTab === 'excel'" class="space-y-4">
          <AAlert
            type="info"
            showIcon
            title="模板要求：表头需包含 歌名、歌手、语种、类型、付费、歌切、备注（≤ 5MB，≤ 10,000 行）；若包含「站点配置」表可在预览时按需勾选同步。"
          >
            <template #action>
              <AButton size="small" :loading="downloadingTpl" @click="handleDownloadTemplate">
                <template #icon><DownloadOutlined /></template>
                下载标准模板
              </AButton>
            </template>
          </AAlert>

          <AUploadDragger
            :fileList="fileList"
            accept=".xlsx"
            :maxCount="1"
            :beforeUpload="beforeExcelUpload"
            @remove="handleRemoveExcel"
          >
            <p class="text-3xl a-color-primary mb-2">
              <FileExcelOutlined v-if="selectedFile" />
              <InboxOutlined v-else />
            </p>
            <p class="text-sm font-500 a-color-text m-0">点击或拖拽 .xlsx 文件到此区域</p>
            <p class="text-xs a-color-text-tertiary mt-1 mb-0">
              解析后先进入差异预览，不会直接改动正式曲库
            </p>
          </AUploadDragger>

          <div class="flex justify-end">
            <AButton
              type="primary"
              :disabled="!selectedFile"
              :loading="uploadingExcel"
              @click="handleUploadExcel"
            >
              <template #icon><UploadOutlined /></template>
              上传并生成预览
            </AButton>
          </div>
        </div>

        <!-- 外部来源管理与抓取 -->
        <ImportSourcesPanel
          v-else
          :streamerId="streamerId"
          :mode="mode"
          @batchCreated="handleBatchCreated"
        />
      </div>
    </section>

    <!-- 导入批次历史（只展示，不支持批次级回滚；误操作回滚请前往歌曲备份） -->
    <section class="console-panel overflow-hidden">
      <div class="px-4 py-3 border-b a-border-border-secondary flex items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <CloudDownloadOutlined class="a-color-text-tertiary" />
          <span class="font-600 text-sm a-color-text">导入批次历史</span>
          <span class="text-xs a-color-text-tertiary">（仅展示记录；如需恢复旧版歌单请前往「歌曲备份」）</span>
        </div>
        <AButton size="small" :loading="historyLoading" @click="fetchHistory">
          <template #icon><ReloadOutlined /></template>
          刷新
        </AButton>
      </div>

      <div class="p-3">
        <ATable
          :loading="historyLoading"
          :columns="historyColumns"
          :dataSource="historyItems"
          rowKey="id"
          size="small"
          :scroll="{ x: 900 }"
          :pagination="{
            current: historyPage,
            pageSize: historyPageSize,
            total: historyTotal,
            showTotal: (t: number) => `共 ${t} 条`,
            onChange: (p: number) => {
              historyPage = p
              fetchHistory()
            }
          }"
        >
          <template #bodyCell="{ column, record }">
            <template v-if="column.key === 'id'">
              <code class="tabular-nums">#{{ record.id }}</code>
            </template>

            <template v-else-if="column.key === 'sourceType'">
              <ATag class="m-0!">{{ SOURCE_LABELS[record.sourceType] ?? record.sourceType }}</ATag>
            </template>

            <template v-else-if="column.key === 'mode'">
              <ATag :color="record.mode === 'replace' ? 'warning' : 'default'" class="m-0!">
                {{ record.mode === 'replace' ? '全量覆盖' : '追加' }}
              </ATag>
            </template>

            <template v-else-if="column.key === 'status'">
              <ATag :color="STATUS_META[record.status as BatchHistoryItem['status']]?.color" class="m-0!">
                {{ STATUS_META[record.status as BatchHistoryItem['status']]?.label ?? record.status }}
              </ATag>
            </template>

            <template v-else-if="column.key === 'stats'">
              <span v-if="record.stats" class="text-xs a-color-text-secondary tabular-nums">
                +{{ record.stats.added }} 新增 / {{ record.stats.updated }} 更新 / {{ record.stats.skipped }} 跳过 /
                {{ record.stats.deleted }} 软删
              </span>
              <span v-else class="a-color-text-tertiary">—</span>
            </template>

            <template v-else-if="column.key === 'createdAt'">
              <ATooltip :title="formatDateTime(record.createdAt)">
                <RelativeTime :datetime="record.createdAt" :tooltip="false" class="text-xs a-color-text-secondary" />
              </ATooltip>
            </template>

            <template v-else-if="column.key === 'actions'">
              <ASpace v-if="record.status === 'previewed' || record.status === 'parsed'" :size="6">
                <AButton size="small" type="link" class="px-0!" @click="activeBatchId = record.id">继续预览</AButton>
                <APopconfirm
                  title="确认取消该待预览批次？"
                  okText="取消"
                  cancelText="保留"
                  @confirm="cancelHistoryBatch(record.id)"
                >
                  <AButton size="small" type="link" danger class="px-0!">取消</AButton>
                </APopconfirm>
              </ASpace>
              <span v-else class="text-xs a-color-text-tertiary">—</span>
            </template>
          </template>
        </ATable>
      </div>
    </section>
  </div>
</template>
