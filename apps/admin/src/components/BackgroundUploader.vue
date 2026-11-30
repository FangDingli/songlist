<script setup lang="ts">
import { ref } from 'vue'
import { message, type UploadFile } from 'antdv-next'
import { DeleteOutlined, InboxOutlined } from '@antdv-next/icons'
import { ApiError, eden, unwrap, uploadFormData } from '../api/client'
import { loadStreamerDetail, syncStreamerRef, type StreamerDetail } from '../stores/auth'
import { formatBytes } from '../utils/format'

const props = defineProps<{
  streamerId: string
  background: StreamerDetail['background']
}>()

const emit = defineEmits<{
  updated: []
}>()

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
      message.success('背景图上传并转码成功（记得点击发布同步线上）')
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
    message.success('当前背景图已移入归档（记得点击发布同步线上）')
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
    <div v-if="background" class="studio-subtle rounded-[6px] p-4 space-y-2.5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="text-sm studio-text-secondary flex flex-wrap items-center gap-x-4 gap-y-1">
          <span>原图尺寸：<strong class="studio-text">{{ background.width }} × {{ background.height }}</strong></span>
          <span>体积：<strong class="studio-text">{{ formatBytes(background.bytes) }}</strong></span>
          <span>Hash：<code>{{ background.hash.slice(0, 10) }}</code></span>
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

      <p class="text-xs studio-text-muted m-0 break-all">
        桌面端：<code>{{ background.desktopUrl }}</code> · 移动端：<code>{{ background.mobileUrl }}</code>
      </p>
    </div>

    <a-upload-dragger
      accept="image/jpeg,image/png,image/webp"
      :show-upload-list="false"
      :disabled="uploading"
      :before-upload="handleBeforeUpload"
    >
      <p class="text-3xl text-[#1677FF] mb-2"><InboxOutlined /></p>
      <p class="text-sm font-500 studio-text m-0">
        {{ uploading ? '正在上传并生成双端 WebP 优化图...' : '点击或拖拽上传背景图（替换时旧图自动归档）' }}
      </p>
      <p class="text-xs studio-text-muted mt-1 mb-0">
        仅支持 JPEG / PNG / WebP，≤ 5MB，像素 ≤ 4096×4096；自动生成 1080px / 1920px WebP
      </p>
    </a-upload-dragger>
  </div>
</template>
