<script setup lang="ts">
import {
  DeleteOutlined,
  DesktopOutlined,
  InboxOutlined,
  MobileOutlined,
  ScissorOutlined,
  UploadOutlined
} from '@antdv-next/icons'
import { App, type UploadFile } from 'antdv-next'
import { computed, onBeforeUnmount, ref } from 'vue'
import { ApiError, readCookie, uploadFormData } from '../api/client'
import { loadStreamerDetail, syncStreamerRef, type StreamerDetail } from '../stores/auth'
import { formatBytes } from '../utils/format'
import ImageCropModal from './ImageCropModal.vue'
import RelativeTime from './RelativeTime.vue'

const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp']

const props = defineProps<{
  streamerId: string
  backgrounds: StreamerDetail['backgrounds']
}>()

const emit = defineEmits<{
  updated: []
}>()

const { message } = App.useApp()

const uploadingSlot = ref<'desktop' | 'mobile' | null>(null)
const deletingSlot = ref<'desktop' | 'mobile' | null>(null)

const cropModalOpen = ref(false)
const cropSourceUrl = ref('')
const cropSourceLabel = ref('')
const cropObjectUrl = ref<string | null>(null)

const desktopBg = computed(() => props.backgrounds?.desktop ?? null)
const mobileBg = computed(() => props.backgrounds?.mobile ?? null)

function revokeCropObjectUrl() {
  if (cropObjectUrl.value) {
    URL.revokeObjectURL(cropObjectUrl.value)
    cropObjectUrl.value = null
  }
}

function extractRawFile(file: UploadFile): File {
  return (file as unknown as { originFileObj?: File }).originFileObj ?? (file as unknown as File)
}

function validateImageFile(raw: File): boolean {
  if (raw.type && !ALLOWED_MIME.includes(raw.type)) {
    message.error('仅支持 JPEG / PNG / WebP 静态图片')
    return false
  }
  if (raw.size > 5 * 1024 * 1024) {
    message.error('背景图大小不能超过 5MB')
    return false
  }
  return true
}

async function uploadToSlot(slot: 'desktop' | 'mobile', blob: Blob, filename: string) {
  uploadingSlot.value = slot
  try {
    const form = new FormData()
    form.append('file', blob, filename)
    form.append('slot', slot)
    const res = await uploadFormData<{
      dataRev: number
      unchanged?: boolean
    }>(`/api/streamers/${encodeURIComponent(props.streamerId)}/backgrounds`, form)

    const label = slot === 'desktop' ? '宽屏（桌面端）' : '窄屏（移动端）'
    if (res.unchanged) {
      message.info(`${label}当前已在使用同一张背景图`)
    } else {
      syncStreamerRef(props.streamerId, { dirty: true })
      message.success(`${label}背景图已上传并转码，记得点击顶部「发布」同步线上`)
    }
    await loadStreamerDetail(props.streamerId).catch(() => {})
    emit('updated')
    return true
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '背景图上传失败')
    return false
  } finally {
    uploadingSlot.value = null
  }
}

async function handleDirectUpload(slot: 'desktop' | 'mobile', file: UploadFile) {
  const raw = extractRawFile(file)
  if (!validateImageFile(raw)) return false
  await uploadToSlot(slot, raw, raw.name || `${slot}.webp`)
  return false
}

function openCropFromDesktop() {
  if (!desktopBg.value) {
    message.info('请先上传一张宽屏背景图，再从中裁剪窄屏竖图')
    return
  }
  revokeCropObjectUrl()
  cropSourceUrl.value = desktopBg.value.originalPreviewUrl
  cropSourceLabel.value = `宽屏原图（${desktopBg.value.width}×${desktopBg.value.height}）`
  cropModalOpen.value = true
}

function handleLocalCropSelect(file: UploadFile) {
  const raw = extractRawFile(file)
  if (!validateImageFile(raw)) return false
  revokeCropObjectUrl()
  const objectUrl = URL.createObjectURL(raw)
  cropObjectUrl.value = objectUrl
  cropSourceUrl.value = objectUrl
  cropSourceLabel.value = raw.name || '本地图片'
  cropModalOpen.value = true
  return false
}

async function handleCropConfirm(blob: Blob, filename: string) {
  const ok = await uploadToSlot('mobile', blob, filename)
  if (ok) {
    cropModalOpen.value = false
    revokeCropObjectUrl()
  }
}

async function handleDeleteSlot(slot: 'desktop' | 'mobile') {
  deletingSlot.value = slot
  try {
    const headers = new Headers()
    const csrf = readCookie('songlist_csrf')
    if (csrf) headers.set('x-csrf-token', csrf)

    const res = await fetch(
      `/api/streamers/${encodeURIComponent(props.streamerId)}/backgrounds?slot=${encodeURIComponent(slot)}`,
      {
        method: 'DELETE',
        headers,
        credentials: 'include'
      }
    )
    if (!res.ok) {
      throw new ApiError('INTERNAL', res.status, '移除背景图失败')
    }

    syncStreamerRef(props.streamerId, { dirty: true })
    await loadStreamerDetail(props.streamerId).catch(() => {})
    message.success(`${slot === 'desktop' ? '宽屏' : '窄屏'}背景图已移入归档，发布后生效`)
    emit('updated')
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '移除背景图失败')
  } finally {
    deletingSlot.value = null
  }
}

onBeforeUnmount(() => {
  revokeCropObjectUrl()
})
</script>

<template>
  <div class="space-y-4">
    <div class="text-xs a-color-text-secondary">
      宽屏与窄屏背景图相互独立；如仅有一张横屏壁纸，可先上传宽屏图再一键「从宽屏图在线裁剪」生成竖屏版本。
    </div>

    <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
      <!-- 宽屏 / 桌面端背景图 -->
      <div
        class="rounded-[8px] border a-border-border-secondary a-bg-fill-quaternary p-4 flex flex-col justify-between gap-3"
      >
        <div class="space-y-3">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0">
              <DesktopOutlined class="a-color-primary shrink-0" />
              <span class="text-sm font-600 a-color-text">宽屏 / 桌面端</span>
              <ATag :color="desktopBg ? 'success' : 'default'" class="m-0! text-[11px]!">
                {{ desktopBg ? '已配置' : '未设置' }}
              </ATag>
            </div>

            <APopconfirm
              v-if="desktopBg"
              title="移除后宽屏背景图将归档留存，发布后生效。确认移除？"
              okText="确认移除"
              cancelText="取消"
              @confirm="handleDeleteSlot('desktop')"
            >
              <AButton danger size="small" type="text" :loading="deletingSlot === 'desktop'">
                <template #icon><DeleteOutlined /></template>
                移除
              </AButton>
            </APopconfirm>
          </div>

          <!-- 16:9 预览图或上传区 -->
          <div
            v-if="desktopBg"
            class="rounded-[6px] overflow-hidden border a-border-border-secondary a-bg-container aspect-video relative"
          >
            <img :src="desktopBg.previewUrl" alt="宽屏背景图预览" class="w-full h-full object-cover block" />
          </div>

          <AUploadDragger
            v-else
            accept="image/jpeg,image/png,image/webp"
            :showUploadList="false"
            :disabled="uploadingSlot !== null"
            :beforeUpload="(file: UploadFile) => handleDirectUpload('desktop', file)"
          >
            <div class="py-3 space-y-1">
              <div class="text-xl a-color-primary">
                <InboxOutlined />
              </div>
              <div class="text-xs font-600 a-color-text">
                {{ uploadingSlot === 'desktop' ? '正在上传转码...' : '点击或拖拽上传宽屏背景图' }}
              </div>
              <div class="text-[11px] a-color-text-tertiary">推荐 16:9 横图 · ≤ 5MB</div>
            </div>
          </AUploadDragger>

          <div v-if="desktopBg" class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] a-color-text-tertiary">
            <span class="font-mono tabular-nums">{{ desktopBg.width }} × {{ desktopBg.height }}</span>
            <span class="tabular-nums">{{ formatBytes(desktopBg.bytes) }}</span>
            <span><RelativeTime :datetime="desktopBg.createdAt" /></span>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2 pt-2 border-t a-border-border-secondary">
          <AUpload
            accept="image/jpeg,image/png,image/webp"
            :showUploadList="false"
            :disabled="uploadingSlot !== null"
            :beforeUpload="(file: UploadFile) => handleDirectUpload('desktop', file)"
          >
            <AButton size="small" :loading="uploadingSlot === 'desktop'">
              <template #icon><UploadOutlined /></template>
              {{ desktopBg ? '替换宽屏图' : '选择文件上传' }}
            </AButton>
          </AUpload>
        </div>
      </div>

      <!-- 窄屏 / 移动端背景图 -->
      <div
        class="rounded-[8px] border a-border-border-secondary a-bg-fill-quaternary p-4 flex flex-col justify-between gap-3"
      >
        <div class="space-y-3">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0">
              <MobileOutlined class="a-color-primary shrink-0" />
              <span class="text-sm font-600 a-color-text">窄屏 / 移动端</span>
              <ATag :color="mobileBg ? 'success' : 'default'" class="m-0! text-[11px]!">
                {{ mobileBg ? '已配置' : '未单独设置' }}
              </ATag>
            </div>

            <APopconfirm
              v-if="mobileBg"
              title="移除后窄屏背景图将归档留存（手机端会回退使用宽屏图或纯色底）。确认移除？"
              okText="确认移除"
              cancelText="取消"
              @confirm="handleDeleteSlot('mobile')"
            >
              <AButton danger size="small" type="text" :loading="deletingSlot === 'mobile'">
                <template #icon><DeleteOutlined /></template>
                移除
              </AButton>
            </APopconfirm>
          </div>

          <!-- 竖屏预览图（居中 9:16 容器，与左侧 16:9 卡片视觉高度平衡） -->
          <div
            v-if="mobileBg"
            class="rounded-[6px] overflow-hidden border a-border-border-secondary a-bg-container aspect-video flex items-center justify-center p-2"
          >
            <img
              :src="mobileBg.previewUrl"
              alt="窄屏背景图预览"
              class="h-full w-auto max-w-full object-contain rounded-[4px] border a-border-border-secondary"
            />
          </div>

          <AUploadDragger
            v-else
            accept="image/jpeg,image/png,image/webp"
            :showUploadList="false"
            :disabled="uploadingSlot !== null"
            :beforeUpload="(file: UploadFile) => handleDirectUpload('mobile', file)"
          >
            <div class="py-3 space-y-1">
              <div class="text-xl a-color-primary">
                <InboxOutlined />
              </div>
              <div class="text-xs font-600 a-color-text">
                {{ uploadingSlot === 'mobile' ? '正在上传转码...' : '点击或拖拽直接上传窄屏图' }}
              </div>
              <div class="text-[11px] a-color-text-tertiary">
                {{ desktopBg ? '未设置时自动沿用宽屏图，也可直接从宽屏图裁剪' : '推荐 9:16 竖图 · ≤ 5MB' }}
              </div>
            </div>
          </AUploadDragger>

          <div v-if="mobileBg" class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] a-color-text-tertiary">
            <span class="font-mono tabular-nums">{{ mobileBg.width }} × {{ mobileBg.height }}</span>
            <span class="tabular-nums">{{ formatBytes(mobileBg.bytes) }}</span>
            <span><RelativeTime :datetime="mobileBg.createdAt" /></span>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2 pt-2 border-t a-border-border-secondary">
          <ATooltip :title="desktopBg ? '从当前宽屏原图在线裁剪出竖屏背景' : '请先在左侧上传宽屏背景图'">
            <AButton
              size="small"
              type="primary"
              ghost
              :disabled="!desktopBg || uploadingSlot !== null"
              @click="openCropFromDesktop"
            >
              <template #icon><ScissorOutlined /></template>
              从宽屏图裁剪
            </AButton>
          </ATooltip>

          <AUpload
            accept="image/jpeg,image/png,image/webp"
            :showUploadList="false"
            :disabled="uploadingSlot !== null"
            :beforeUpload="handleLocalCropSelect"
          >
            <AButton size="small" :disabled="uploadingSlot !== null">
              <template #icon><ScissorOutlined /></template>
              选图并裁剪
            </AButton>
          </AUpload>

          <AUpload
            accept="image/jpeg,image/png,image/webp"
            :showUploadList="false"
            :disabled="uploadingSlot !== null"
            :beforeUpload="(file: UploadFile) => handleDirectUpload('mobile', file)"
          >
            <AButton size="small" :loading="uploadingSlot === 'mobile'">
              <template #icon><UploadOutlined /></template>
              {{ mobileBg ? '直接替换' : '直接上传' }}
            </AButton>
          </AUpload>
        </div>
      </div>
    </div>

    <ImageCropModal
      v-model:open="cropModalOpen"
      :sourceUrl="cropSourceUrl"
      :sourceLabel="cropSourceLabel"
      :submitting="uploadingSlot === 'mobile'"
      @confirm="handleCropConfirm"
    />
  </div>
</template>
