<script setup lang="ts">
import { ref, watch } from 'vue'
import { message, type UploadFile } from 'antdv-next'
import { InboxOutlined } from '@antdv-next/icons'
import { ApiError, uploadFormData } from '../api/client'
import { loadStreamerDetail, syncStreamerRef } from '../stores/auth'

const props = defineProps<{
  open: boolean
  streamerId: string
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  imported: []
}>()

const mode = ref<'append' | 'replace'>('append')
const confirmText = ref('')
const selectedFile = ref<File | null>(null)
const fileList = ref<UploadFile[]>([])
const uploading = ref(false)
const warnings = ref<string[]>([])

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      mode.value = 'append'
      confirmText.value = ''
      selectedFile.value = null
      fileList.value = []
      warnings.value = []
    }
  },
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
        ? `全量覆盖成功：新增 ${res.stats.added} 首，软删旧歌 ${res.stats.deleted} 首（未发布，请点击发布同步线上）`
        : `追加导入成功：新增 ${res.stats.added} 首（未发布，请点击发布同步线上）`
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
  <a-modal
    :open="open"
    title="导入 Excel 歌单（阶段 1 简单版）"
    ok-text="确认导入"
    cancel-text="关闭"
    :confirm-loading="uploading"
    :ok-button-props="{
      disabled: !selectedFile || (mode === 'replace' && confirmText.trim().toLowerCase() !== streamerId),
    }"
    @update:open="(v: boolean) => emit('update:open', v)"
    @ok="handleSubmit"
  >
    <div class="space-y-4 py-1">
      <a-alert
        type="info"
        show-icon
        title="请使用标准模板（包含「歌曲列表」工作表与表头：歌名、歌手、语种、类型、付费、歌切、备注；≤ 5MB，≤ 10,000 行）。导入仅写入数据库，不会自动发布。"
      />

      <a-upload-dragger
        :file-list="fileList"
        accept=".xlsx"
        :max-count="1"
        :before-upload="beforeUpload"
        @remove="handleRemove"
      >
        <p class="text-3xl text-[#1677FF] mb-2"><InboxOutlined /></p>
        <p class="text-sm m-0">点击或拖拽 .xlsx 文件到此区域</p>
      </a-upload-dragger>

      <div>
        <div class="text-sm font-500 mb-2">导入模式</div>
        <a-radio-group v-model:value="mode">
          <a-radio value="append">追加到歌单末尾（推荐）</a-radio>
          <a-radio value="replace">全量覆盖（软删全部旧歌）</a-radio>
        </a-radio-group>
      </div>

      <template v-if="mode === 'replace'">
        <a-alert
          type="warning"
          show-icon
          title="全量覆盖会将当前歌单中全部旧歌软删除（可在「显示已删除」或「歌曲备份」恢复），并记录审计日志。"
        />
        <div>
          <p class="text-sm mb-1">
            请输入主播 id <code>{{ streamerId }}</code> 确认全量覆盖：
          </p>
          <a-input v-model:value="confirmText" :placeholder="`输入 ${streamerId}`" />
        </div>
      </template>

      <a-alert
        v-if="warnings.length > 0"
        type="warning"
        show-icon
        title="导入已完成，但有以下提示："
      >
        <template #description>
          <ul class="pl-4 m-0 text-xs space-y-1">
            <li v-for="(w, idx) in warnings" :key="idx">{{ w }}</li>
          </ul>
        </template>
      </a-alert>
    </div>
  </a-modal>
</template>
