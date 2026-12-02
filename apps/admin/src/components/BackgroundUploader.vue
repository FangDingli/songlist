<script setup lang="ts">
import { DeleteOutlined, InboxOutlined, PictureOutlined } from '@antdv-next/icons'
import { App, type UploadFile } from 'antdv-next'
import { ref } from 'vue'
import { ApiError, eden, unwrap, uploadFormData } from '../api/client'
import { loadStreamerDetail, syncStreamerRef, type StreamerDetail } from '../stores/auth'
import { formatBytes } from '../utils/format'
import RelativeTime from './RelativeTime.vue'

const props = defineProps<{
  streamerId: string
  background: StreamerDetail['background']
}>()

const emit = defineEmits<{
  updated: []
}>()

const { message } = App.useApp()
const uploading = ref(false)
const deleting = ref(false)

async function handleBeforeUpload(file: UploadFile) {
  const raw = (file as unknown as { originFileObj?: File }).originFileObj ?? (file as unknown as File)
  const allowedMime = ['image/jpeg', 'image/png', 'image/webp']
  if (raw.type && !allowedMime.includes(raw.type)) {
    message.error('仅支持 JPEG / PNG / WebP 静态图片')
    return false
  }
  if (raw.size > 5 * 1024 * 1024) {
    message.error('背景图大小不能超过 5MB')
    return false
  }

  uploading.value = true
  try {
    const form = new FormData()
    form.append('file', raw)
    const res = await uploadFormData<{
      background: StreamerDetail['background']
      dataRev: number
      unchanged?: boolean
    }>(`/api/streamers/${encodeURIComponent(props.streamerId)}/backgrounds`, form)

    if (res.unchanged) {
      message.info('当前已在使用同一张背景图')
    } else {
      syncStreamerRef(props.streamerId, { dirty: true })
      message.success('背景图上传并转码成功，请记得点击顶部「发布」同步线上')
    }
    await loadStreamerDetail(props.streamerId).catch(() => {})
    emit('updated')
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '背景图上传失败')
  } finally {
    uploading.value = false
  }
  return false
}

async function handleDelete() {
  deleting.value = true
  try {
    await unwrap(eden.api.streamers({ id: props.streamerId }).backgrounds.delete())
    syncStreamerRef(props.streamerId, { dirty: true })
    await loadStreamerDetail(props.streamerId).catch(() => {})
    message.success('当前背景图已移入归档，发布后生效')
    emit('updated')
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '移除背景图失败')
  } finally {
    deleting.value = false
  }
}
</script>

<template>
  <div class="space-y-4">
    <div v-if="background" class="rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary p-4 space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2.5 min-w-0">
          <PictureOutlined class="text-base a-color-primary shrink-0" />
          <span class="text-sm font-600 a-color-text">当前背景图已就绪</span>
          <a-tag color="success" class="m-0!">双端 WebP</a-tag>
        </div>

        <a-popconfirm
          title="移除后当前背景图将归档留存（不会物理删除），发布后观众页不再显示背景图。确认移除？"
          ok-text="确认移除"
          cancel-text="取消"
          @confirm="handleDelete"
        >
          <a-button danger size="small" :loading="deleting">
            <template #icon><DeleteOutlined /></template>
            移除背景图
          </a-button>
        </a-popconfirm>
      </div>

      <a-descriptions size="small" :column="{ xs: 1, sm: 2 }">
        <a-descriptions-item label="原始分辨率">
          <span class="tabular-nums">{{ background.width }} × {{ background.height }}</span>
        </a-descriptions-item>
        <a-descriptions-item label="原图体积">
          <span class="tabular-nums">{{ formatBytes(background.bytes) }}</span>
        </a-descriptions-item>
        <a-descriptions-item label="内容摘要">
          <code>{{ background.hash.slice(0, 12) }}</code>
        </a-descriptions-item>
        <a-descriptions-item label="上传时间">
          <RelativeTime :datetime="background.createdAt" />
        </a-descriptions-item>
        <a-descriptions-item label="桌面端路径">
          <code class="break-all">{{ background.desktopUrl }}</code>
        </a-descriptions-item>
        <a-descriptions-item label="移动端路径">
          <code class="break-all">{{ background.mobileUrl }}</code>
        </a-descriptions-item>
      </a-descriptions>
    </div>

    <a-upload-dragger
      accept="image/jpeg,image/png,image/webp"
      :show-upload-list="false"
      :disabled="uploading"
      :before-upload="handleBeforeUpload"
    >
      <div class="py-3 space-y-1.5">
        <div class="text-2xl a-color-primary">
          <InboxOutlined />
        </div>
        <div class="text-sm font-600 a-color-text">
          {{ uploading ? '正在上传并转码为双端 WebP...' : '点击或拖拽上传背景图' }}
        </div>
        <div class="text-xs a-color-text-tertiary">
          支持 JPEG / PNG / WebP，≤ 5MB，像素 ≤ 4096×4096；替换时旧图自动归档留存
        </div>
      </div>
    </a-upload-dragger>
  </div>
</template>
