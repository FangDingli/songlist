<script setup lang="ts">
import {
  CheckCircleFilled,
  DeleteOutlined,
  DownloadOutlined,
  FileExcelOutlined,
  InboxOutlined,
  WarningFilled
} from '@antdv-next/icons'
import { App, type UploadFile } from 'antdv-next'
import { ref, watch } from 'vue'
import { ApiError, downloadAuthenticatedFile, uploadFormData } from '../api/client'
import { loadStreamerDetail, syncStreamerRef } from '../stores/auth'
import { formatBytes } from '../utils/format'

const props = defineProps<{
  open: boolean
  streamerId: string
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  imported: []
}>()

const { message } = App.useApp()
const mode = ref<'append' | 'replace'>('append')
const confirmText = ref('')
const selectedFile = ref<File | null>(null)
const fileList = ref<UploadFile[]>([])
const uploading = ref(false)
const downloadingTemplate = ref(false)
const warnings = ref<string[]>([])

watch(
  () => props.open,
  isOpen => {
    if (isOpen) {
      mode.value = 'append'
      confirmText.value = ''
      selectedFile.value = null
      fileList.value = []
      warnings.value = []
    }
  }
)

function beforeUpload(file: UploadFile) {
  const raw = (file as unknown as { originFileObj?: File }).originFileObj ?? (file as unknown as File)
  if (!file.name.toLowerCase().endsWith('.xlsx')) {
    message.error('仅支持 .xlsx 格式的 Excel 模板文件')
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

function handleRemove() {
  selectedFile.value = null
  fileList.value = []
}

async function handleDownloadTemplate() {
  downloadingTemplate.value = true
  try {
    await downloadAuthenticatedFile('/api/templates/songlist.xlsx', 'songlist.xlsx')
    message.success('标准 Excel 模板已开始下载')
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '模板下载失败')
  } finally {
    downloadingTemplate.value = false
  }
}

async function handleSubmit() {
  if (!selectedFile.value) {
    message.warning('请先选择 .xlsx 文件')
    return
  }
  if (mode.value === 'replace' && confirmText.value.trim().toLowerCase() !== props.streamerId) {
    message.warning(`全量覆盖请输入主播 id「${props.streamerId}」确认`)
    return
  }

  uploading.value = true
  warnings.value = []
  try {
    const form = new FormData()
    form.append('file', selectedFile.value)
    form.append('mode', mode.value)
    if (mode.value === 'replace') {
      form.append('confirm', confirmText.value.trim())
    }

    const res = await uploadFormData<{
      stats: { added: number; deleted: number }
      warnings: string[]
      dataRev: number
    }>(`/api/streamers/${encodeURIComponent(props.streamerId)}/imports/excel-simple`, form)

    syncStreamerRef(props.streamerId, { dirty: true })
    await loadStreamerDetail(props.streamerId).catch(() => {})
    warnings.value = res.warnings

    const summary =
      mode.value === 'replace'
        ? `全量覆盖成功：写入 ${res.stats.added} 首，软删旧歌 ${res.stats.deleted} 首（未发布）`
        : `追加导入成功：新增 ${res.stats.added} 首（未发布）`
    message.success(summary)

    emit('imported')
    if (res.warnings.length === 0) {
      emit('update:open', false)
    }
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : 'Excel 导入失败')
  } finally {
    uploading.value = false
  }
}
</script>

<template>
  <AModal
    :open="open"
    title="导入 Excel 歌单"
    okText="开始导入"
    cancelText="关闭"
    :confirmLoading="uploading"
    :width="520"
    :okButtonProps="{
      disabled: !selectedFile || (mode === 'replace' && confirmText.trim().toLowerCase() !== streamerId)
    }"
    @update:open="(v: boolean) => emit('update:open', v)"
    @ok="handleSubmit"
  >
    <div class="space-y-4 pt-2">
      <AAlert
        type="info"
        showIcon
        title="导入仅读取第一个工作表（Sheet1），表头需包含：歌名、歌手、语种、类型、付费、歌切、备注（≤ 5MB / ≤ 10,000 行）。导入只写草稿库，不会自动发布。"
      />

      <div
        class="rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary px-3.5 py-2.5 flex items-center justify-between gap-3"
      >
        <div class="flex items-center gap-2.5 min-w-0">
          <FileExcelOutlined class="text-base a-color-success shrink-0" />
          <div class="min-w-0">
            <div class="text-xs font-600 a-color-text truncate">标准歌单模板（songlist.xlsx）</div>
            <div class="text-[11px] a-color-text-tertiary truncate">包含规定表头列，按模板填写后即可上传</div>
          </div>
        </div>
        <AButton size="small" :loading="downloadingTemplate" class="shrink-0" @click="handleDownloadTemplate">
          <template #icon><DownloadOutlined /></template>
          下载模板
        </AButton>
      </div>

      <div
        v-if="selectedFile"
        class="rounded-[6px] border a-border-primary-border a-bg-primary-bg px-3.5 py-3 flex items-center justify-between gap-3"
      >
        <div class="flex items-center gap-3 min-w-0">
          <FileExcelOutlined class="text-lg a-color-success shrink-0" />
          <div class="min-w-0">
            <div class="text-sm font-600 a-color-text truncate">{{ selectedFile.name }}</div>
            <div class="text-xs a-color-text-secondary tabular-nums">{{ formatBytes(selectedFile.size) }}</div>
          </div>
        </div>
        <AButton size="small" type="text" danger @click="handleRemove">
          <template #icon><DeleteOutlined /></template>
          移除
        </AButton>
      </div>

      <AUploadDragger
        v-else
        :fileList="fileList"
        accept=".xlsx"
        :maxCount="1"
        :showUploadList="false"
        :beforeUpload="beforeUpload"
      >
        <div class="py-3 space-y-1.5">
          <div class="text-2xl a-color-primary"><InboxOutlined /></div>
          <div class="text-sm font-600 a-color-text">点击或拖拽 .xlsx 文件到此区域</div>
          <div class="text-xs a-color-text-tertiary">仅支持标准模板 · 单文件 ≤ 5MB</div>
        </div>
      </AUploadDragger>

      <div>
        <div class="text-xs font-600 a-color-text-secondary mb-2">导入模式</div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div
            role="button"
            tabindex="0"
            class="text-left p-3 rounded-[6px] border cursor-pointer transition-colors"
            :class="
              mode === 'append'
                ? 'a-bg-primary-bg a-border-primary'
                : 'a-bg-container a-border-border-secondary hover:a-border-border'
            "
            @click="mode = 'append'"
            @keydown.enter.prevent="mode = 'append'"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="text-sm font-600 a-color-text">追加导入（默认）</span>
              <CheckCircleFilled v-if="mode === 'append'" class="a-color-primary" />
            </div>
            <p class="text-xs a-color-text-secondary mt-1 mb-0 leading-relaxed">
              保留当前曲库，将表格中的歌曲追加到歌单末尾。
            </p>
          </div>

          <div
            role="button"
            tabindex="0"
            class="text-left p-3 rounded-[6px] border cursor-pointer transition-colors"
            :class="
              mode === 'replace'
                ? 'a-bg-warning-bg a-border-warning'
                : 'a-bg-container a-border-border-secondary hover:a-border-border'
            "
            @click="mode = 'replace'"
            @keydown.enter.prevent="mode = 'replace'"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="text-sm font-600 a-color-text">全量覆盖</span>
              <WarningFilled v-if="mode === 'replace'" class="a-color-warning" />
            </div>
            <p class="text-xs a-color-text-secondary mt-1 mb-0 leading-relaxed">
              软删当前全部旧歌后写入新曲目，并记录审计日志。
            </p>
          </div>
        </div>
      </div>

      <template v-if="mode === 'replace'">
        <AAlert
          type="warning"
          showIcon
          title="全量覆盖会将当前全部旧歌标记为软删除（可在「显示已删除」或「歌曲快照备份」中找回）。"
        />
        <div>
          <p class="text-xs a-color-text mb-1.5">
            请输入主播 ID
            <code>{{ streamerId }}</code>
            以确认全量覆盖：
          </p>
          <AInput v-model:value="confirmText" :placeholder="`输入 ${streamerId}`" />
        </div>
      </template>

      <AAlert v-if="warnings.length > 0" type="warning" showIcon title="导入已完成，以下行存在提示：">
        <template #description>
          <ul class="pl-4 m-0 text-xs space-y-1">
            <li v-for="(w, idx) in warnings" :key="idx">{{ w }}</li>
          </ul>
        </template>
      </AAlert>
    </div>
  </AModal>
</template>
