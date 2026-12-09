<script setup lang="ts">
import {
  CheckCircleFilled,
  CloudDownloadOutlined,
  CustomerServiceOutlined,
  DownloadOutlined,
  FileExcelOutlined,
  InboxOutlined,
  ReloadOutlined,
  UploadOutlined,
  WarningFilled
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

interface ImportStats {
  added: number
  updated: number
  skipped: number
  deleted: number
}

interface BatchHistoryItem {
  id: number
  streamerId: string
  sourceType: 'excel' | 'starlwr' | '2some' | 'suki'
  sourceId: number | null
  mode: 'append' | 'replace'
  status: 'parsed' | 'previewed' | 'applied' | 'cancelled' | 'expired'
  stats: ImportStats | null
  createdAt: string
  appliedAt: string | null
  expiresAt: string | null
}

const SOURCE_LABELS: Record<string, string> = {
  excel: 'Excel 表格',
  starlwr: 'songlist.cc',
  '2some': '2some.ren',
  suki: 'suki.live'
}

const STATUS_META: Record<BatchHistoryItem['status'], { label: string; color: string }> = {
  parsed: { label: '解析中', color: 'processing' },
  previewed: { label: '待确认', color: 'blue' },
  applied: { label: '已完成', color: 'success' },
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
  stats: ImportStats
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
  { title: '编号', key: 'id', width: 76 },
  { title: '来源', key: 'sourceType', width: 120 },
  { title: '方式', key: 'mode', width: 100 },
  { title: '状态', key: 'status', width: 100 },
  { title: '导入结果', key: 'stats', width: 260 },
  { title: '时间', key: 'createdAt', width: 160 },
  { title: '操作', key: 'actions', width: 140, fixed: 'end' }
]

function formatStatsSummary(stats: ImportStats): string {
  const parts: string[] = []
  if (stats.added > 0) parts.push(`新增 ${stats.added} 首`)
  if (stats.updated > 0) parts.push(`更新 ${stats.updated} 首`)
  if (stats.skipped > 0) parts.push(`跳过 ${stats.skipped} 首`)
  if (stats.deleted > 0) parts.push(`移除 ${stats.deleted} 首`)
  return parts.length > 0 ? parts.join(' · ') : '曲库无变动'
}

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
    message.error(err instanceof ApiError ? err.message : '加载导入记录失败')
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
    message.warning('请先选择要上传的 .xlsx 表格')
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
    message.success(`已读取 ${res.summary.total} 首歌曲，请核对下方结果`)
    await fetchHistory()
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '读取 Excel 失败，请检查表格格式')
  } finally {
    uploadingExcel.value = false
  }
}

function handleBatchCreated(batchId: number) {
  lastApplied.value = null
  activeBatchId.value = batchId
  void fetchHistory()
}

function handleApplied(res: { batchId: number; stats: ImportStats; dataRev: number }) {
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
    message.info('已取消该次导入')
    await fetchHistory()
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '取消失败')
  }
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
        <div class="console-eyebrow">IMPORT · /{{ streamerId }}</div>
        <h1 class="text-xl font-600 a-color-text m-0 mt-1">导入歌单</h1>
        <p class="text-xs a-color-text-secondary mt-1 mb-0">
          支持上传 Excel 歌单，或直接粘贴 songlist.cc / 2some.ren / suki.live
          歌单网址导入；导入前会先展示核对预览，确认后才会改动曲库。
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
          { title: '选择导入方式', description: '上传表格或同步外部歌单' },
          { title: '核对重名歌曲', description: '确认重复歌曲保留哪一首' },
          { title: '导入完成', description: '检查无误后发布上线' }
        ]"
      />
    </div>

    <!-- 完成态横幅 -->
    <AAlert
      v-if="lastApplied && activeBatchId === null"
      type="success"
      showIcon
      title="导入已完成（尚未发布到观众页）"
      :description="`${formatStatsSummary(lastApplied.stats)}。你可以先去「歌曲管理」检查，确认无误后再发布上线。`"
    >
      <template #action>
        <ASpace :size="8">
          <AButton size="small" @click="router.push(`/streamers/${streamerId}/songs`)">查看歌曲</AButton>
          <PublishButton :streamerId="streamerId" dirty size="small" label="立即发布上线" />
        </ASpace>
      </template>
    </AAlert>

    <!-- Step 2：预览与重名核对面板 -->
    <ImportPreviewPanel
      v-if="activeBatchId !== null"
      :batchId="activeBatchId"
      :streamerId="streamerId"
      @applied="handleApplied"
      @cancelled="handleCancelled"
    />

    <!-- Step 1：导入方式与来源 -->
    <section v-else class="console-panel p-5 space-y-5">
      <!-- 导入方式 -->
      <div class="space-y-2.5">
        <div class="text-sm font-600 a-color-text">1. 选择导入方式</div>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div
            role="button"
            tabindex="0"
            class="text-left p-3.5 rounded-[6px] border cursor-pointer transition-colors"
            :class="
              mode === 'append'
                ? 'a-bg-primary-bg a-border-primary'
                : 'a-bg-container a-border-border-secondary hover:a-border-border'
            "
            @click="mode = 'append'"
            @keydown.enter.prevent="mode = 'append'"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="text-sm font-600 a-color-text">追加导入（推荐）</span>
              <CheckCircleFilled v-if="mode === 'append'" class="a-color-primary" />
            </div>
            <p class="text-xs a-color-text-secondary mt-1 mb-0 leading-relaxed">
              保留现有歌单，把新歌曲加进来；遇到同名歌曲时，可在下一步选择保留哪一首。
            </p>
          </div>

          <div
            role="button"
            tabindex="0"
            class="text-left p-3.5 rounded-[6px] border cursor-pointer transition-colors"
            :class="
              mode === 'replace'
                ? 'a-bg-warning-bg a-border-warning'
                : 'a-bg-container a-border-border-secondary hover:a-border-border'
            "
            @click="mode = 'replace'"
            @keydown.enter.prevent="mode = 'replace'"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="text-sm font-600 a-color-text">全部替换</span>
              <WarningFilled v-if="mode === 'replace'" class="a-color-warning" />
            </div>
            <p class="text-xs a-color-text-secondary mt-1 mb-0 leading-relaxed">
              以本次导入的歌单为准，不在本次列表里的旧歌会被移除（仍可在「歌曲管理」或「歌曲备份」中找回）。
            </p>
          </div>
        </div>
      </div>

      <!-- 来源选择 -->
      <div class="space-y-3 pt-4 border-t a-border-border-secondary">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="text-sm font-600 a-color-text">2. 选择歌单来源</div>
          <ASegmented
            :value="sourceTab"
            :options="[
              { label: '上传 Excel (.xlsx)', value: 'excel' },
              { label: '从外部歌单同步', value: 'remote' }
            ]"
            @change="handleSourceTabChange"
          />
        </div>

        <!-- Excel 上传区 -->
        <div v-if="sourceTab === 'excel'" class="space-y-4">
          <AAlert
            type="info"
            showIcon
            title="请按标准模板填写，模板文件内已填写好表头和示例数据，表头内的文字请不要修改。"
          >
            <template #action>
              <AButton size="small" :loading="downloadingTpl" @click="handleDownloadTemplate">
                <template #icon><DownloadOutlined /></template>
                下载标准模板
              </AButton>
            </template>
            <template #description>
              <div>
                1. 网页歌单里歌曲顺序默认按照 Excel 里的顺序出现，所以如果想要新歌优先显示可以往前插入，也可以通过 Excel
                随意调整任意歌曲的顺序
              </div>
              <div>
                2. 可设置歌曲付费，"付费"
                一栏可以写需要的付费内容，礼物名、SC、舰队等均可，会原样显示在卡片右上角，同时卡片边缘会变红用于强调
              </div>
              <div>3. 歌切一栏可以填写 BV 号，有 BV 号的歌曲卡片会在右上角显示标识，点击可以跳转具体投稿</div>
              <div>4. "类型" 一栏会被代码智能分隔成页面上的 tag 用于点击筛选，目前支持中、英文的分号、顿号、斜杠。</div>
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
            <p class="text-sm font-500 a-color-text m-0">点击或拖拽 .xlsx 文件到这里</p>
            <p class="text-xs a-color-text-tertiary mt-1 mb-0">上传后会先进入核对预览，不会直接改动现有歌单</p>
          </AUploadDragger>

          <div class="flex justify-end">
            <AButton type="primary" :disabled="!selectedFile" :loading="uploadingExcel" @click="handleUploadExcel">
              <template #icon><UploadOutlined /></template>
              上传并核对
            </AButton>
          </div>
        </div>

        <!-- 外部来源管理与抓取 -->
        <ImportSourcesPanel v-else :streamerId="streamerId" :mode="mode" @batchCreated="handleBatchCreated" />
      </div>
    </section>

    <!-- 导入记录 -->
    <section class="console-panel overflow-hidden">
      <div class="px-4 py-3 border-b a-border-border-secondary flex items-center justify-between gap-2">
        <div class="flex items-center gap-2 flex-wrap">
          <CloudDownloadOutlined class="a-color-text-tertiary" />
          <span class="font-600 text-sm a-color-text">导入记录</span>
          <span class="text-xs a-color-text-tertiary">（仅作记录查看；如需恢复旧版歌单，请前往「歌曲备份」）</span>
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
                {{ record.mode === 'replace' ? '全部替换' : '追加导入' }}
              </ATag>
            </template>

            <template v-else-if="column.key === 'status'">
              <ATag :color="STATUS_META[record.status as BatchHistoryItem['status']]?.color" class="m-0!">
                {{ STATUS_META[record.status as BatchHistoryItem['status']]?.label ?? record.status }}
              </ATag>
            </template>

            <template v-else-if="column.key === 'stats'">
              <span v-if="record.stats" class="text-xs a-color-text-secondary tabular-nums">
                {{ formatStatsSummary(record.stats) }}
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
                <AButton size="small" type="link" class="px-0!" @click="activeBatchId = record.id">继续核对</AButton>
                <APopconfirm
                  title="确定取消这次导入吗？"
                  okText="确定取消"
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
