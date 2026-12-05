<script setup lang="ts">
import { ReloadOutlined, ScissorOutlined, ZoomInOutlined, ZoomOutOutlined } from '@antdv-next/icons'
import { App, type SegmentedProps } from 'antdv-next'
import { computed, onBeforeUnmount, ref, watch } from 'vue'

type AspectKey = '9:16' | '9:19.5' | '3:4'

const ASPECT_PRESETS: Record<AspectKey, { label: string; ratio: number; outW: number; outH: number }> = {
  '9:16': { label: '9:16 手机竖屏', ratio: 9 / 16, outW: 900, outH: 1600 },
  '9:19.5': { label: '9:19.5 全面屏', ratio: 9 / 19.5, outW: 900, outH: 1950 },
  '3:4': { label: '3:4 竖版', ratio: 3 / 4, outW: 900, outH: 1200 }
}

const STAGE_W = 520
const STAGE_H = 380

const props = withDefaults(
  defineProps<{
    open: boolean
    sourceUrl: string
    sourceLabel?: string
    submitting?: boolean
  }>(),
  {
    sourceLabel: '待裁剪图片',
    submitting: false
  }
)

const emit = defineEmits<{
  'update:open': [value: boolean]
  confirm: [blob: Blob, filename: string]
}>()

const { message } = App.useApp()

const aspectKey = ref<AspectKey>('9:16')
const loadingImg = ref(false)
const loadError = ref('')
const imgEl = ref<HTMLImageElement | null>(null)
const imgW = ref(0)
const imgH = ref(0)

const zoom = ref(1)
const offsetX = ref(0)
const offsetY = ref(0)

const dragging = ref(false)
let dragStartX = 0
let dragStartY = 0
let originOffsetX = 0
let originOffsetY = 0

const aspectOptions: SegmentedProps['options'] = [
  { value: '9:16', label: '9:16 手机竖屏' },
  { value: '9:19.5', label: '9:19.5 全面屏' },
  { value: '3:4', label: '3:4 竖版' }
]

const preset = computed(() => ASPECT_PRESETS[aspectKey.value])

/** 裁剪框在画布舞台中的像素尺寸 */
const cropBox = computed(() => {
  const maxH = STAGE_H - 36
  const maxW = STAGE_W - 60
  let h = maxH
  let w = Math.round(h * preset.value.ratio)
  if (w > maxW) {
    w = maxW
    h = Math.round(w / preset.value.ratio)
  }
  return { w, h }
})

/** 保证图片始终完全铺满裁剪框的最小缩放比例 */
const minScale = computed(() => {
  if (!imgW.value || !imgH.value) return 1
  return Math.max(cropBox.value.w / imgW.value, cropBox.value.h / imgH.value)
})

const displayScale = computed(() => minScale.value * zoom.value)
const displayW = computed(() => imgW.value * displayScale.value)
const displayH = computed(() => imgH.value * displayScale.value)

function clampOffsets(nx: number, ny: number): { x: number; y: number } {
  const maxX = Math.max(0, (displayW.value - cropBox.value.w) / 2)
  const maxY = Math.max(0, (displayH.value - cropBox.value.h) / 2)
  return {
    x: Math.max(-maxX, Math.min(maxX, nx)),
    y: Math.max(-maxY, Math.min(maxY, ny))
  }
}

function resetView() {
  zoom.value = 1
  offsetX.value = 0
  offsetY.value = 0
}

function handleAspectChange(val: string | number) {
  if (val === '9:16' || val === '9:19.5' || val === '3:4') {
    aspectKey.value = val
    const clamped = clampOffsets(offsetX.value, offsetY.value)
    offsetX.value = clamped.x
    offsetY.value = clamped.y
  }
}

function updateZoom(nextZoom: number) {
  const clampedZoom = Math.max(1, Math.min(3, Number(nextZoom.toFixed(2))))
  zoom.value = clampedZoom
  const clamped = clampOffsets(offsetX.value, offsetY.value)
  offsetX.value = clamped.x
  offsetY.value = clamped.y
}

function handleWheel(e: WheelEvent) {
  if (!imgEl.value) return
  const delta = e.deltaY < 0 ? 0.1 : -0.1
  updateZoom(zoom.value + delta)
}

function onPointerDown(e: PointerEvent) {
  if (!imgEl.value) return
  dragging.value = true
  dragStartX = e.clientX
  dragStartY = e.clientY
  originOffsetX = offsetX.value
  originOffsetY = offsetY.value
  ;(e.currentTarget as HTMLElement | null)?.setPointerCapture?.(e.pointerId)
}

function onPointerMove(e: PointerEvent) {
  if (!dragging.value) return
  const clamped = clampOffsets(originOffsetX + (e.clientX - dragStartX), originOffsetY + (e.clientY - dragStartY))
  offsetX.value = clamped.x
  offsetY.value = clamped.y
}

function onPointerUp(e: PointerEvent) {
  dragging.value = false
  ;(e.currentTarget as HTMLElement | null)?.releasePointerCapture?.(e.pointerId)
}

function loadImage(url: string) {
  if (!url) return
  loadingImg.value = true
  loadError.value = ''
  imgEl.value = null
  imgW.value = 0
  imgH.value = 0

  const img = new Image()
  img.crossOrigin = 'anonymous'
  img.addEventListener(
    'load',
    () => {
      imgEl.value = img
      imgW.value = img.naturalWidth
      imgH.value = img.naturalHeight
      loadingImg.value = false
      resetView()
    },
    { once: true }
  )
  img.addEventListener(
    'error',
    () => {
      loadingImg.value = false
      loadError.value = '图片加载失败，请重试或改选本地图片'
    },
    { once: true }
  )
  img.src = url
}

async function handleConfirmCrop() {
  const img = imgEl.value
  if (!img || !imgW.value || !imgH.value) {
    message.warning('请等待图片加载完成')
    return
  }

  const scale = displayScale.value
  const cropW = cropBox.value.w
  const cropH = cropBox.value.h

  // 将舞台裁剪框映射回原图像素坐标
  const imgLeftInStage = -displayW.value / 2 + offsetX.value
  const imgTopInStage = -displayH.value / 2 + offsetY.value
  const boxLeftInStage = -cropW / 2
  const boxTopInStage = -cropH / 2

  const sx = Math.max(0, (boxLeftInStage - imgLeftInStage) / scale)
  const sy = Math.max(0, (boxTopInStage - imgTopInStage) / scale)
  const sw = Math.min(imgW.value - sx, cropW / scale)
  const sh = Math.min(imgH.value - sy, cropH / scale)

  const outW = preset.value.outW
  const outH = preset.value.outH
  const canvas = document.createElement('canvas')
  canvas.width = outW
  canvas.height = outH
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    message.error('当前浏览器不支持 Canvas 裁剪')
    return
  }

  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH)

  const encode = (mime: string, quality?: number) =>
    new Promise<Blob | null>(resolve => canvas.toBlob(b => resolve(b), mime, quality))

  let blob = await encode('image/webp', 0.92)
  let ext = 'webp'
  if (!blob) {
    blob = await encode('image/png')
    ext = 'png'
  }
  if (!blob) {
    message.error('裁剪生成图片失败，请重试')
    return
  }

  emit('confirm', blob, `mobile-crop-${aspectKey.value.replace(':', 'x')}.${ext}`)
}

watch(
  () => [props.open, props.sourceUrl] as const,
  ([isOpen, url]) => {
    if (isOpen && url) {
      loadImage(url)
    }
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  imgEl.value = null
})
</script>

<template>
  <AModal
    :open="open"
    title="在线裁剪窄屏（移动端）背景图"
    okText="确认裁剪并上传"
    cancelText="取消"
    :confirmLoading="submitting"
    :okButtonProps="{ disabled: loadingImg || Boolean(loadError) || !imgEl }"
    :width="580"
    @update:open="(v: boolean) => emit('update:open', v)"
    @ok="handleConfirmCrop"
  >
    <div class="pt-2 space-y-3.5">
      <!-- 比例与来源栏 -->
      <div class="flex flex-wrap items-center justify-between gap-2">
        <ASegmented :value="aspectKey" :options="aspectOptions" size="small" @change="handleAspectChange" />
        <ATag class="m-0! font-mono text-[11px]! tabular-nums">输出 {{ preset.outW }} × {{ preset.outH }}</ATag>
      </div>

      <!-- 交互式拖拽缩放裁剪舞台 -->
      <div
        class="relative mx-auto rounded-[8px] overflow-hidden select-none border a-border-border-secondary"
        :class="imgEl ? 'cursor-grab active:cursor-grabbing' : ''"
        :style="{
          width: '100%',
          maxWidth: `${STAGE_W}px`,
          height: `${STAGE_H}px`,
          backgroundColor: '#0F1117',
          touchAction: 'none'
        }"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
        @wheel.prevent="handleWheel"
      >
        <div v-if="loadingImg" class="absolute inset-0 flex items-center justify-center">
          <ASpin />
        </div>

        <div v-else-if="loadError" class="absolute inset-0 flex items-center justify-center p-6 text-center">
          <span class="text-xs a-color-error">{{ loadError }}</span>
        </div>

        <template v-else-if="imgEl">
          <!-- 原图画布层（以舞台中心为基准定位） -->
          <img
            :src="sourceUrl"
            alt="裁剪预览"
            draggable="false"
            class="pointer-events-none max-w-none absolute left-1/2 top-1/2"
            :style="{
              width: `${displayW}px`,
              height: `${displayH}px`,
              transform: `translate(calc(-50% + ${offsetX}px), calc(-50% + ${offsetY}px))`
            }"
          />

          <!-- 居中竖屏裁剪取景框 + 四周半透明遮罩 -->
          <div
            class="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 border-2 border-white rounded-[4px]"
            :style="{
              width: `${cropBox.w}px`,
              height: `${cropBox.h}px`,
              boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.58)'
            }"
          >
            <!-- 三分辅助构图线 -->
            <div class="absolute inset-y-0 left-1/3 w-px bg-white/30" />
            <div class="absolute inset-y-0 left-2/3 w-px bg-white/30" />
            <div class="absolute inset-x-0 top-1/3 h-px bg-white/30" />
            <div class="absolute inset-x-0 top-2/3 h-px bg-white/30" />
          </div>
        </template>
      </div>

      <!-- 缩放滑块与快捷控制 -->
      <div class="flex items-center gap-3 px-1">
        <ATooltip title="缩小">
          <AButton size="small" type="text" :disabled="zoom <= 1" @click="updateZoom(zoom - 0.15)">
            <template #icon><ZoomOutOutlined /></template>
          </AButton>
        </ATooltip>

        <ASlider
          :value="zoom"
          :min="1"
          :max="3"
          :step="0.02"
          class="flex-1 my-0!"
          @change="(v: unknown) => updateZoom(Number(v) || 1)"
        />

        <ATooltip title="放大">
          <AButton size="small" type="text" :disabled="zoom >= 3" @click="updateZoom(zoom + 0.15)">
            <template #icon><ZoomInOutlined /></template>
          </AButton>
        </ATooltip>

        <span class="font-mono text-xs a-color-text-secondary tabular-nums w-11 text-right">
          {{ Math.round(zoom * 100) }}%
        </span>

        <AButton size="small" @click="resetView">
          <template #icon><ReloadOutlined /></template>
          复位
        </AButton>
      </div>

      <div class="flex items-center justify-between text-xs a-color-text-tertiary px-1">
        <span class="inline-flex items-center gap-1">
          <ScissorOutlined />
          <span>拖拽图片调整构图位置，滚轮或滑块控制缩放</span>
        </span>
        <span class="truncate max-w-180px">来源：{{ sourceLabel }}</span>
      </div>
    </div>
  </AModal>
</template>
