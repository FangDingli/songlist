<script setup lang="ts">
import {
  ReloadOutlined,
  RotateLeftOutlined,
  RotateRightOutlined,
  ScissorOutlined,
  ZoomInOutlined,
  ZoomOutOutlined
} from '@antdv-next/icons'
import { App, type SegmentedProps } from 'antdv-next'
import { Cropper, type CropperCanvas, type CropperImage, type CropperSelection } from 'cropperjs'
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'

type AspectKey = 'free' | '9:16' | '9:19.5' | '3:4'

interface SelectionRect {
  x: number
  y: number
  width: number
  height: number
}

const ASPECT_RATIOS: Record<AspectKey, number> = {
  free: Number.NaN,
  '9:16': 9 / 16,
  '9:19.5': 9 / 19.5,
  '3:4': 3 / 4
}

const MAX_OUTPUT_EDGE = 1950

/** Cropper.js v2 自定义模板：开启移动图片、自由拖拽/缩放选区、网格构图线与主题高亮色 */
const CROPPER_V2_TEMPLATE = [
  '<cropper-canvas background theme-color="#1677ff" style="width:100%;height:100%;">',
  '  <cropper-image initial-fit="contain" rotatable scalable translatable></cropper-image>',
  '  <cropper-shade hidden></cropper-shade>',
  '  <cropper-handle action="move" plain></cropper-handle>',
  '  <cropper-selection initial-coverage="0.82" min-inset="0" movable resizable outlined precise>',
  '    <cropper-grid role="grid" bordered covered></cropper-grid>',
  '    <cropper-crosshair centered></cropper-crosshair>',
  '    <cropper-handle action="move" theme-color="rgba(255, 255, 255, 0.25)"></cropper-handle>',
  '    <cropper-handle action="n-resize"></cropper-handle>',
  '    <cropper-handle action="e-resize"></cropper-handle>',
  '    <cropper-handle action="s-resize"></cropper-handle>',
  '    <cropper-handle action="w-resize"></cropper-handle>',
  '    <cropper-handle action="ne-resize"></cropper-handle>',
  '    <cropper-handle action="nw-resize"></cropper-handle>',
  '    <cropper-handle action="se-resize"></cropper-handle>',
  '    <cropper-handle action="sw-resize"></cropper-handle>',
  '  </cropper-selection>',
  '</cropper-canvas>'
].join('')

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

const aspectKey = ref<AspectKey>('free')
const loadingImg = ref(false)
const loadError = ref('')
const ready = ref(false)
const stageRef = ref<HTMLDivElement | null>(null)
const cropSize = ref<{ w: number; h: number }>({ w: 0, h: 0 })

let cropper: Cropper | null = null
let cropperCanvas: CropperCanvas | null = null
let cropperImage: CropperImage | null = null
let cropperSelection: CropperSelection | null = null
let sourceImageEl: HTMLImageElement | null = null
let removeSelectionListener: (() => void) | null = null
let removeImageTransformListener: (() => void) | null = null

const aspectOptions: SegmentedProps['options'] = [
  { value: 'free', label: '自由裁剪' },
  { value: '9:16', label: '9:16 竖屏' },
  { value: '9:19.5', label: '9:19.5 全面屏' },
  { value: '3:4', label: '3:4 竖版' }
]

/** 判断选区矩形是否完整落在图片可视边界内（带 1px 浮点容差） */
function isRectInside(inner: SelectionRect, outer: SelectionRect): boolean {
  const tol = 1
  return (
    inner.x >= outer.x - tol &&
    inner.y >= outer.y - tol &&
    inner.x + inner.width <= outer.x + outer.width + tol &&
    inner.y + inner.height <= outer.y + outer.height + tol
  )
}

/** 计算当前图片在 cropper-canvas 坐标系中的可视边界 */
function getImageRectInCanvas(): SelectionRect | null {
  if (!cropperCanvas || !cropperImage) return null
  const canvasRect = cropperCanvas.getBoundingClientRect()
  const imgRect = cropperImage.getBoundingClientRect()
  if (canvasRect.width <= 0 || imgRect.width <= 0 || imgRect.height <= 0) return null
  return {
    x: imgRect.left - canvasRect.left,
    y: imgRect.top - canvasRect.top,
    width: imgRect.width,
    height: imgRect.height
  }
}

/** 根据选区在图片上的占比实时估算原图导出像素（最长边收敛到 MAX_OUTPUT_EDGE） */
function recomputeOutputSize(sel?: SelectionRect) {
  if (!cropperSelection || !cropperImage) return
  const imgBounds = getImageRectInCanvas()
  const naturalW = cropperImage.$image.naturalWidth
  const naturalH = cropperImage.$image.naturalHeight
  if (!imgBounds || !naturalW || !naturalH) return

  const rect: SelectionRect = sel ?? {
    x: cropperSelection.x,
    y: cropperSelection.y,
    width: cropperSelection.width,
    height: cropperSelection.height
  }
  if (rect.width <= 0 || rect.height <= 0) return

  // 旋转 90/270° 时自然宽高对调
  const imgIsPortrait = imgBounds.height > imgBounds.width
  const natIsPortrait = naturalH > naturalW
  const effectiveNatW = imgIsPortrait === natIsPortrait ? naturalW : naturalH
  const effectiveNatH = imgIsPortrait === natIsPortrait ? naturalH : naturalW

  let outW = Math.max(1, Math.round((rect.width / imgBounds.width) * effectiveNatW))
  let outH = Math.max(1, Math.round((rect.height / imgBounds.height) * effectiveNatH))

  if (outW > MAX_OUTPUT_EDGE || outH > MAX_OUTPUT_EDGE) {
    const scale = Math.min(MAX_OUTPUT_EDGE / outW, MAX_OUTPUT_EDGE / outH)
    outW = Math.max(1, Math.round(outW * scale))
    outH = Math.max(1, Math.round(outH * scale))
  }
  cropSize.value = { w: outW, h: outH }
}

/** 将选区收缩居中到当前图片边界内，切换比例或旋转后防止越界留白 */
function fitSelectionInsideImage(ratio: number) {
  if (!cropperSelection) return
  const imgBounds = getImageRectInCanvas()
  if (!imgBounds) return

  const coverage = 0.85
  let w = imgBounds.width * coverage
  let h = imgBounds.height * coverage

  if (Number.isFinite(ratio) && ratio > 0) {
    if (w / h > ratio) {
      w = h * ratio
    } else {
      h = w / ratio
    }
  }

  const x = imgBounds.x + (imgBounds.width - w) / 2
  const y = imgBounds.y + (imgBounds.height - h) / 2
  cropperSelection.$change(x, y, w, h, ratio)
  recomputeOutputSize({ x, y, width: w, height: h })
}

function destroyCropper() {
  removeSelectionListener?.()
  removeSelectionListener = null
  removeImageTransformListener?.()
  removeImageTransformListener = null

  if (cropper) {
    cropper.destroy()
    cropper = null
  }
  cropperCanvas = null
  cropperImage = null
  cropperSelection = null

  if (sourceImageEl) {
    sourceImageEl.remove()
    sourceImageEl = null
  }
  if (stageRef.value) {
    stageRef.value.replaceChildren()
  }

  ready.value = false
  cropSize.value = { w: 0, h: 0 }
}

async function mountCropper(url: string) {
  destroyCropper()
  if (!props.open || !url) return

  loadingImg.value = true
  loadError.value = ''

  await nextTick()
  const container = stageRef.value
  if (!container || !props.open) return

  // 用隐藏原图元素承载 src，由 Cropper v2 接管渲染至 container 中
  const img = document.createElement('img')
  img.crossOrigin = 'anonymous'
  img.alt = '待裁剪背景图'
  img.src = url
  img.style.display = 'none'
  container.appendChild(img)
  sourceImageEl = img

  const instance = new Cropper(img, {
    container,
    template: CROPPER_V2_TEMPLATE
  })
  cropper = instance
  cropperCanvas = instance.getCropperCanvas()
  cropperImage = instance.getCropperImage()
  cropperSelection = instance.getCropperSelection()

  if (!cropperImage || !cropperSelection) {
    loadingImg.value = false
    loadError.value = '裁剪组件初始化失败，请刷新重试'
    return
  }

  // 监听选区变更：限制选区不超出图片可视区域并实时刷新导出像素
  const onSelectionChange = (event: Event) => {
    const detail = (event as CustomEvent<SelectionRect>).detail
    if (!detail) return
    const imgBounds = getImageRectInCanvas()
    if (imgBounds && !isRectInside(detail, imgBounds)) {
      event.preventDefault()
      return
    }
    recomputeOutputSize(detail)
  }
  cropperSelection.addEventListener('change', onSelectionChange)
  removeSelectionListener = () => cropperSelection?.removeEventListener('change', onSelectionChange)

  const onImageTransform = () => {
    recomputeOutputSize()
  }
  cropperImage.addEventListener('transform', onImageTransform)
  removeImageTransformListener = () => cropperImage?.removeEventListener('transform', onImageTransform)

  try {
    await cropperImage.$ready()
    // 确认组件尚未被关闭或切换为其他图片
    if (cropper !== instance || !props.open) return

    cropperImage.$center('contain')
    const ratio = ASPECT_RATIOS[aspectKey.value]
    cropperSelection.aspectRatio = ratio
    await nextTick()
    fitSelectionInsideImage(ratio)

    loadingImg.value = false
    ready.value = true
  } catch {
    if (cropper !== instance) return
    destroyCropper()
    loadingImg.value = false
    loadError.value = '图片加载失败，请重试或改选本地图片'
  }
}

function handleAspectChange(val: string | number) {
  if (val === 'free' || val === '9:16' || val === '9:19.5' || val === '3:4') {
    aspectKey.value = val
    if (cropperSelection) {
      const ratio = ASPECT_RATIOS[val]
      cropperSelection.aspectRatio = ratio
      fitSelectionInsideImage(ratio)
    }
  }
}

function handleZoom(delta: number) {
  cropperImage?.$zoom(delta)
}

function handleRotate(deg: number) {
  if (!cropperImage) return
  cropperImage.$rotate(`${deg}deg`)
  nextTick(() => {
    fitSelectionInsideImage(ASPECT_RATIOS[aspectKey.value])
  })
}

function handleReset() {
  if (!cropperImage || !cropperSelection) return
  cropperImage.$resetTransform().$center('contain')
  nextTick(() => {
    fitSelectionInsideImage(ASPECT_RATIOS[aspectKey.value])
  })
}

async function handleConfirmCrop() {
  if (!cropperSelection || !ready.value) {
    message.warning('请等待图片加载完成')
    return
  }

  recomputeOutputSize()
  const targetW = cropSize.value.w
  const targetH = cropSize.value.h

  const canvas = await cropperSelection.$toCanvas({
    ...(targetW > 0 && targetH > 0 ? { width: targetW, height: targetH } : {}),
    beforeDraw(ctx) {
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
    }
  })

  if (!canvas || canvas.width === 0 || canvas.height === 0) {
    message.error('裁剪区域无效，请重新调整裁剪框')
    return
  }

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

  const suffix = aspectKey.value === 'free' ? 'free' : aspectKey.value.replace(':', 'x')
  emit('confirm', blob, `mobile-crop-${suffix}.${ext}`)
}

watch(
  () => [props.open, props.sourceUrl] as const,
  ([isOpen, url]) => {
    if (isOpen && url) {
      void mountCropper(url)
    } else {
      destroyCropper()
      loadingImg.value = false
      loadError.value = ''
    }
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  destroyCropper()
})
</script>

<template>
  <AModal
    :open="open"
    title="在线裁剪窄屏（移动端）背景图"
    okText="确认裁剪并上传"
    cancelText="取消"
    :confirmLoading="submitting"
    :okButtonProps="{ disabled: loadingImg || Boolean(loadError) || !ready }"
    :width="640"
    destroyOnHidden
    @update:open="(v: boolean) => emit('update:open', v)"
    @ok="handleConfirmCrop"
  >
    <div class="pt-2 space-y-3.5">
      <!-- 比例预设与实时输出尺寸 -->
      <div class="flex flex-wrap items-center justify-between gap-2">
        <ASegmented :value="aspectKey" :options="aspectOptions" size="small" @change="handleAspectChange" />
        <ATag v-if="cropSize.w > 0" class="m-0! font-mono text-[11px]! tabular-nums">
          输出 {{ cropSize.w }} × {{ cropSize.h }}
        </ATag>
      </div>

      <!-- Cropper.js v2 自由裁剪舞台 -->
      <div
        class="relative mx-auto rounded-[8px] overflow-hidden select-none border a-border-border-secondary"
        style="width: 100%; height: 400px; background-color: #0f1117"
      >
        <div
          v-if="loadingImg && !loadError"
          class="absolute inset-0 z-10 flex items-center justify-center bg-[#0f1117]/75"
        >
          <ASpin />
        </div>

        <div v-if="loadError" class="absolute inset-0 z-10 flex items-center justify-center p-6 text-center">
          <span class="text-xs a-color-error">{{ loadError }}</span>
        </div>

        <div ref="stageRef" class="w-full h-full" />
      </div>

      <!-- 快捷操作栏（缩放 / 旋转 / 复位） -->
      <div class="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <ASpace :size="6" wrap>
          <ATooltip title="缩小">
            <AButton size="small" :disabled="!ready" @click="handleZoom(-0.15)">
              <template #icon><ZoomOutOutlined /></template>
              缩小
            </AButton>
          </ATooltip>
          <ATooltip title="放大">
            <AButton size="small" :disabled="!ready" @click="handleZoom(0.15)">
              <template #icon><ZoomInOutlined /></template>
              放大
            </AButton>
          </ATooltip>
          <ATooltip title="逆时针旋转 90°">
            <AButton size="small" :disabled="!ready" @click="handleRotate(-90)">
              <template #icon><RotateLeftOutlined /></template>
            </AButton>
          </ATooltip>
          <ATooltip title="顺时针旋转 90°">
            <AButton size="small" :disabled="!ready" @click="handleRotate(90)">
              <template #icon><RotateRightOutlined /></template>
            </AButton>
          </ATooltip>
        </ASpace>

        <AButton size="small" :disabled="!ready" @click="handleReset">
          <template #icon><ReloadOutlined /></template>
          复位
        </AButton>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-2 text-xs a-color-text-tertiary px-0.5">
        <span class="inline-flex items-center gap-1">
          <ScissorOutlined />
          <span>拖拽裁剪框四边与四角可自由调整区域，滚轮或双指可缩放图片</span>
        </span>
        <span class="truncate max-w-200px">来源：{{ sourceLabel }}</span>
      </div>
    </div>
  </AModal>
</template>
