<script setup lang="ts">
import {
  CheckOutlined,
  CopyOutlined,
  DownloadOutlined,
  ExportOutlined,
  QrcodeOutlined,
  WarningOutlined
} from '@antdv-next/icons'
import { computeViewerTheme } from '@songlist/viewer-ui'
import { App, type Color, type SegmentedProps } from 'antdv-next'
import QRCode from 'qrcode'
import { computed, nextTick, ref, watch } from 'vue'
import StreamerAvatar from './StreamerAvatar.vue'

type DotStyle = 'square' | 'rounded' | 'dots'
type ColorMode = 'classic' | 'theme' | 'custom'
type OutputMode = 'qr' | 'poster'
type AvatarShape = 'rounded' | 'circle'

const PUBLIC_ORIGIN = 'https://vupsong.com'

const props = withDefaults(
  defineProps<{
    open: boolean
    streamerId: string
    title?: string
    theme?: string | null
    themeForced?: boolean
    uid?: string | null
    avatar?: string | null
    avatarManual?: boolean
  }>(),
  {
    title: '',
    theme: null,
    themeForced: false,
    uid: null,
    avatar: null,
    avatarManual: false
  }
)

const emit = defineEmits<{
  'update:open': [value: boolean]
}>()

const { message } = App.useApp()

const canvasRef = ref<HTMLCanvasElement | null>(null)
const dotStyle = ref<DotStyle>('rounded')
const colorMode = ref<ColorMode>('classic')
const customColor = ref('#1677FF')
const showAvatar = ref(true)
const avatarShape = ref<AvatarShape>('rounded')
const outputMode = ref<OutputMode>('qr')
const posterCaption = ref('扫码打开歌单')

const copiedUrl = ref(false)
const downloading = ref(false)
const corsAvatarImg = ref<HTMLImageElement | null>(null)
const corsAvatarFailed = ref(false)

const qrUrl = computed(() => `${PUBLIC_ORIGIN}/${props.streamerId}`)
const displayTitle = computed(() => props.title?.trim() || props.streamerId)

const dotStyleOptions: SegmentedProps['options'] = [
  { value: 'square', label: '经典方格' },
  { value: 'rounded', label: '圆润方块' },
  { value: 'dots', label: '柔和圆点' }
]

const colorModeOptions: SegmentedProps['options'] = [
  { value: 'classic', label: '经典墨黑' },
  { value: 'theme', label: '主播主题色' },
  { value: 'custom', label: '自定义' }
]

const outputModeOptions: SegmentedProps['options'] = [
  { value: 'qr', label: '纯二维码' },
  { value: 'poster', label: '分享海报卡' }
]

const avatarShapeOptions: SegmentedProps['options'] = [
  { value: 'rounded', label: '圆角方形' },
  { value: 'circle', label: '正圆形' }
]

const colorPresets = [
  {
    label: '推荐扫码深色',
    colors: ['#1F1F1F', '#1E3A8A', '#0F766E', '#7C2D12', '#831843', '#4C1D95', '#14532D', '#991B1B']
  }
]

const viewerTheme = computed(() => computeViewerTheme(props.theme, false, props.themeForced))

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim()
  if (!/^[0-9a-f]{6}$/i.test(clean)) return [31, 31, 31]
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16)
  ]
}

function toHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)))
  return `#${[clamp(r), clamp(g), clamp(b)].map(v => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase()
}

function hexLuminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map(v => v / 255) as [number, number, number]
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

/** 将主播主题色适当压深至高对比度区间，避免浅粉/明黄导致手机扫码困难 */
function ensureScanSafeColor(hex: string): string {
  let [r, g, b] = parseHex(hex)
  let current = toHex(r, g, b)
  let guard = 0
  while (hexLuminance(current) > 0.18 && guard < 12) {
    r *= 0.85
    g *= 0.85
    b *= 0.85
    current = toHex(r, g, b)
    guard += 1
  }
  return current
}

const themeScanColor = computed(() => ensureScanSafeColor(viewerTheme.value.brand))

const qrDarkColor = computed(() => {
  if (colorMode.value === 'classic') return '#1F1F1F'
  if (colorMode.value === 'theme') return themeScanColor.value
  return customColor.value
})

const isLowContrastWarning = computed(() => colorMode.value === 'custom' && hexLuminance(customColor.value) > 0.36)

const hasAvatarSource = computed(() => Boolean((props.uid?.trim() && !props.avatarManual) || props.avatar?.trim()))

/** 若外链头像未通过同源代理或 CORS 绘入 Canvas，则在预览区用 DOM 叠加显示头像 */
const showDomAvatarFallback = computed(() => showAvatar.value && hasAvatarSource.value && !corsAvatarImg.value)

function loadObjectUrlImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.addEventListener('load', () => resolve(img), { once: true })
    img.addEventListener('error', () => reject(new Error('avatar load failed')), { once: true })
    img.src = url
  })
}

let avatarLoadSeq = 0

async function loadAvatarForCanvas() {
  const seq = ++avatarLoadSeq
  corsAvatarImg.value = null
  corsAvatarFailed.value = false

  if (!props.open || !hasAvatarSource.value) return

  // 通过同源后端头像代理获取图片（无跨域限制，导出 PNG / 海报卡可直接内嵌主播头像，避免控制台 CORS 报错）
  try {
    const proxyUrl = `/api/streamers/${encodeURIComponent(props.streamerId)}/avatar-proxy`
    const res = await fetch(proxyUrl, { credentials: 'same-origin' })
    if (seq !== avatarLoadSeq) return
    if (res.status === 200) {
      const blob = await res.blob()
      const objectUrl = URL.createObjectURL(blob)
      try {
        const img = await loadObjectUrlImage(objectUrl)
        if (seq !== avatarLoadSeq) return
        corsAvatarImg.value = img
        corsAvatarFailed.value = false
        renderPreview()
        return
      } finally {
        URL.revokeObjectURL(objectUrl)
      }
    }
  } catch {
    /* 代理不可用时优雅降级到预览 DOM 头像叠加 */
  }

  if (seq === avatarLoadSeq) {
    corsAvatarFailed.value = true
    renderPreview()
  }
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2))
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

function isFinderModule(row: number, col: number, count: number): boolean {
  return (row < 7 && col < 7) || (row < 7 && col >= count - 7) || (row >= count - 7 && col < 7)
}

function drawFinderEye(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  cell: number,
  style: DotStyle,
  fg: string,
  bg: string
) {
  const outer = cell * 7
  const middle = cell * 5
  const inner = cell * 3

  if (style === 'square') {
    ctx.fillStyle = fg
    ctx.fillRect(x, y, outer, outer)
    ctx.fillStyle = bg
    ctx.fillRect(x + cell, y + cell, middle, middle)
    ctx.fillStyle = fg
    ctx.fillRect(x + cell * 2, y + cell * 2, inner, inner)
    return
  }

  const outerRadius = style === 'dots' ? cell * 2.2 : cell * 1.5
  const middleRadius = style === 'dots' ? cell * 1.45 : cell * 0.9
  const innerRadius = style === 'dots' ? cell * 1.5 : cell * 0.72

  ctx.fillStyle = fg
  roundRectPath(ctx, x, y, outer, outer, outerRadius)
  ctx.fill()

  ctx.fillStyle = bg
  roundRectPath(ctx, x + cell, y + cell, middle, middle, middleRadius)
  ctx.fill()

  ctx.fillStyle = fg
  if (style === 'dots') {
    ctx.beginPath()
    ctx.arc(x + outer / 2, y + outer / 2, inner / 2, 0, Math.PI * 2)
    ctx.fill()
  } else {
    roundRectPath(ctx, x + cell * 2, y + cell * 2, inner, inner, innerRadius)
    ctx.fill()
  }
}

function drawAvatarCover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, dx: number, dy: number, dSize: number) {
  const sw = img.naturalWidth || img.width
  const sh = img.naturalHeight || img.height
  if (!sw || !sh) return
  const side = Math.min(sw, sh)
  const sx = (sw - side) / 2
  const sy = (sh - side) / 2
  ctx.drawImage(img, sx, sy, side, side, dx, dy, dSize, dSize)
}

/** 在指定矩形区域绘制高精自定义样式二维码（含安全中心头像留白区） */
function drawQrRegion(
  ctx: CanvasRenderingContext2D,
  ox: number,
  oy: number,
  size: number,
  opts: {
    url: string
    style: DotStyle
    fg: string
    bg: string
    withAvatarZone: boolean
    avatarImg: HTMLImageElement | null
    shape: AvatarShape
  }
) {
  const qr = QRCode.create(opts.url, { errorCorrectionLevel: 'H' })
  const count = qr.modules.size
  const marginModules = 2
  const total = count + marginModules * 2
  const cell = size / total
  const startX = ox + marginModules * cell
  const startY = oy + marginModules * cell

  ctx.fillStyle = opts.bg
  ctx.fillRect(ox, oy, size, size)

  // H 级纠错可容忍最高 30% 遮挡；留白区宽度取 ~23%（面积仅约 5.3%），兼具美观与秒扫成功率
  const center = (count - 1) / 2
  const halfHole = Math.max(2.6, Math.round(count * 0.115))

  const inLogoHole = (r: number, c: number) => {
    if (!opts.withAvatarZone) return false
    if (opts.shape === 'circle') {
      return Math.hypot(r - center, c - center) <= halfHole + 0.35
    }
    return Math.abs(r - center) <= halfHole && Math.abs(c - center) <= halfHole
  }

  // 绘制三个定位码眼
  drawFinderEye(ctx, startX, startY, cell, opts.style, opts.fg, opts.bg)
  drawFinderEye(ctx, startX + (count - 7) * cell, startY, cell, opts.style, opts.fg, opts.bg)
  drawFinderEye(ctx, startX, startY + (count - 7) * cell, cell, opts.style, opts.fg, opts.bg)

  // 绘制数据码点
  ctx.fillStyle = opts.fg
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (isFinderModule(r, c, count) || inLogoHole(r, c)) continue
      if (!qr.modules.get(r, c)) continue

      const x = startX + c * cell
      const y = startY + r * cell

      if (opts.style === 'square') {
        ctx.fillRect(x, y, cell + 0.35, cell + 0.35)
      } else if (opts.style === 'dots') {
        ctx.beginPath()
        ctx.arc(x + cell / 2, y + cell / 2, cell * 0.43, 0, Math.PI * 2)
        ctx.fill()
      } else {
        const inset = cell * 0.06
        const side = cell - inset * 2
        roundRectPath(ctx, x + inset, y + inset, side, side, side * 0.34)
        ctx.fill()
      }
    }
  }

  // 若成功通过 CORS 载入头像，直接绘制到中心安全白框内
  if (opts.withAvatarZone && opts.avatarImg) {
    const boxSize = (halfHole * 2 + 0.6) * cell
    const bx = ox + (size - boxSize) / 2
    const by = oy + (size - boxSize) / 2
    const pad = boxSize * 0.1
    const imgSize = boxSize - pad * 2
    const ix = bx + pad
    const iy = by + pad

    ctx.save()
    ctx.fillStyle = '#FFFFFF'
    if (opts.shape === 'circle') {
      ctx.beginPath()
      ctx.arc(ox + size / 2, oy + size / 2, boxSize / 2, 0, Math.PI * 2)
      ctx.fill()
      ctx.lineWidth = Math.max(1.5, size * 0.0025)
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.08)'
      ctx.stroke()

      ctx.beginPath()
      ctx.arc(ox + size / 2, oy + size / 2, imgSize / 2, 0, Math.PI * 2)
      ctx.clip()
      drawAvatarCover(ctx, opts.avatarImg, ix, iy, imgSize)
    } else {
      const outerR = boxSize * 0.22
      const innerR = imgSize * 0.18
      roundRectPath(ctx, bx, by, boxSize, boxSize, outerR)
      ctx.fill()
      ctx.lineWidth = Math.max(1.5, size * 0.0025)
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.08)'
      ctx.stroke()

      roundRectPath(ctx, ix, iy, imgSize, imgSize, innerR)
      ctx.clip()
      drawAvatarCover(ctx, opts.avatarImg, ix, iy, imgSize)
    }
    ctx.restore()
  }
}

/** 渲染纯二维码或分享海报卡到指定 Canvas */
function renderToCanvas(canvas: HTMLCanvasElement, targetWidth: number, forDownload = false) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const fontStack =
    '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif'
  const monoStack = '"SFMono-Regular", Consolas, Menlo, "PingFang SC", "Microsoft YaHei", monospace'
  const fg = qrDarkColor.value
  const withAvatarZone = showAvatar.value && hasAvatarSource.value

  if (outputMode.value === 'qr') {
    canvas.width = targetWidth
    canvas.height = targetWidth
    drawQrRegion(ctx, 0, 0, targetWidth, {
      url: qrUrl.value,
      style: dotStyle.value,
      fg,
      bg: '#FFFFFF',
      // 导出时若头像未通过 CORS 绘入，自动补全中心码点，避免下载图出现空白洞
      withAvatarZone: withAvatarZone && (!forDownload || Boolean(corsAvatarImg.value)),
      avatarImg: corsAvatarImg.value,
      shape: avatarShape.value
    })
    return
  }

  // 分享海报卡：宽 targetWidth，高约 1.28 倍（精致打印/发图比例）
  const w = targetWidth
  const h = Math.round(targetWidth * 1.28)
  canvas.width = w
  canvas.height = h

  const brand = viewerTheme.value.brand
  const [br, bgC, bb] = parseHex(brand)
  const softTint = `rgba(${br}, ${bgC}, ${bb}, 0.09)`
  const borderTint = `rgba(${br}, ${bgC}, ${bb}, 0.22)`

  // 卡片底色与浅柔主题洗底
  ctx.fillStyle = '#FFFFFF'
  ctx.fillRect(0, 0, w, h)
  ctx.fillStyle = softTint
  ctx.fillRect(0, 0, w, h)

  // 顶部主播主题细饰条
  ctx.fillStyle = brand
  ctx.fillRect(0, 0, w, Math.round(w * 0.018))

  // 居中白卡容器
  const padX = Math.round(w * 0.07)
  const padTop = Math.round(w * 0.075)
  const cardW = w - padX * 2
  const cardH = h - padTop - padX
  const cardR = Math.round(w * 0.036)

  ctx.save()
  ctx.fillStyle = '#FFFFFF'
  roundRectPath(ctx, padX, padTop, cardW, cardH, cardR)
  ctx.fill()
  ctx.lineWidth = Math.max(1.5, w * 0.0022)
  ctx.strokeStyle = borderTint
  ctx.stroke()
  ctx.restore()

  // 标题区
  const titleY = padTop + Math.round(w * 0.1)
  ctx.fillStyle = '#181C24'
  ctx.font = `700 ${Math.round(w * 0.056)}px ${fontStack}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const clippedTitle = displayTitle.value.length > 16 ? `${displayTitle.value.slice(0, 15)}…` : displayTitle.value
  ctx.fillText(clippedTitle, w / 2, titleY)

  // 地址胶囊
  const urlText = `vupsong.com/${props.streamerId}`
  ctx.font = `500 ${Math.round(w * 0.028)}px ${monoStack}`
  const urlMetrics = ctx.measureText(urlText)
  const pillW = Math.min(cardW - w * 0.12, urlMetrics.width + w * 0.065)
  const pillH = Math.round(w * 0.056)
  const pillX = (w - pillW) / 2
  const pillY = titleY + Math.round(w * 0.048)

  ctx.fillStyle = softTint
  roundRectPath(ctx, pillX, pillY, pillW, pillH, pillH / 2)
  ctx.fill()
  ctx.fillStyle = fg
  ctx.fillText(urlText, w / 2, pillY + pillH / 2 + 1)

  // 居中二维码主体
  const qrSize = Math.round(cardW * 0.84)
  const qrX = Math.round((w - qrSize) / 2)
  const qrY = pillY + pillH + Math.round(w * 0.04)

  drawQrRegion(ctx, qrX, qrY, qrSize, {
    url: qrUrl.value,
    style: dotStyle.value,
    fg,
    bg: '#FFFFFF',
    withAvatarZone: withAvatarZone && (!forDownload || Boolean(corsAvatarImg.value)),
    avatarImg: corsAvatarImg.value,
    shape: avatarShape.value
  })

  // 底部引导语
  const captionText = posterCaption.value.trim() || '扫码打开歌单'
  const captionY = qrY + qrSize + Math.round((padTop + cardH - (qrY + qrSize)) / 2)
  ctx.fillStyle = '#5B6270'
  ctx.font = `500 ${Math.round(w * 0.032)}px ${fontStack}`
  ctx.fillText(captionText, w / 2, captionY)
}

function renderPreview() {
  const canvas = canvasRef.value
  if (!canvas || !props.open || !props.streamerId) return
  try {
    renderToCanvas(canvas, 760)
  } catch {
    /* 忽略渲染异常 */
  }
}

function handleDotStyleChange(val: string | number) {
  if (val === 'square' || val === 'rounded' || val === 'dots') {
    dotStyle.value = val
  }
}

function handleColorModeChange(val: string | number) {
  if (val === 'classic' || val === 'theme' || val === 'custom') {
    colorMode.value = val
  }
}

function handleOutputModeChange(val: string | number) {
  if (val === 'qr' || val === 'poster') {
    outputMode.value = val
  }
}

function handleAvatarShapeChange(val: string | number) {
  if (val === 'rounded' || val === 'circle') {
    avatarShape.value = val
  }
}

function handleCustomColorChange(value: Color) {
  const hex = value.toHexString?.()
  if (hex) customColor.value = hex.toUpperCase()
}

async function copyUrl() {
  try {
    await navigator.clipboard.writeText(qrUrl.value)
    copiedUrl.value = true
    message.success('歌单链接已复制')
    setTimeout(() => {
      copiedUrl.value = false
    }, 1800)
  } catch {
    message.error('复制失败，请手动选中链接复制')
  }
}

async function handleDownloadPng() {
  if (!props.streamerId) return
  downloading.value = true
  try {
    const offscreen = document.createElement('canvas')
    renderToCanvas(offscreen, outputMode.value === 'poster' ? 1080 : 1024, true)
    const blob = await new Promise<Blob | null>(resolve => offscreen.toBlob(resolve, 'image/png'))
    if (!blob) {
      message.error('生成 PNG 失败，请重试')
      return
    }
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    const suffix = outputMode.value === 'poster' ? '分享海报' : '二维码'
    a.download = `${displayTitle.value}-${suffix}.png`
    document.body.append(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
    message.success(`${suffix} PNG 已开始下载`)
  } catch {
    message.error('二维码导出失败，请重试')
  } finally {
    downloading.value = false
  }
}

watch(
  () => [props.open, props.streamerId, props.uid, props.avatar, props.avatarManual] as const,
  async ([isOpen]) => {
    if (!isOpen) return
    await nextTick()
    renderPreview()
    loadAvatarForCanvas()
  }
)

watch(
  [
    dotStyle,
    colorMode,
    customColor,
    showAvatar,
    avatarShape,
    outputMode,
    posterCaption,
    () => props.theme,
    () => props.title
  ],
  async () => {
    if (!props.open) return
    await nextTick()
    renderPreview()
  }
)
</script>

<template>
  <AModal :open="open" :width="700" :footer="null" @update:open="(v: boolean) => emit('update:open', v)">
    <template #title>
      <div class="flex items-center gap-2">
        <QrcodeOutlined class="a-color-primary" />
        <span>歌单二维码与分享卡</span>
        <ATag class="m-0! font-mono text-xs!">/{{ streamerId }}</ATag>
      </div>
    </template>

    <div class="pt-2 space-y-4">
      <!-- 固定线上地址条 -->
      <div
        class="rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary px-3 py-2 flex items-center justify-between gap-2 flex-wrap"
      >
        <div class="flex items-center gap-2 min-w-0">
          <span class="text-xs a-color-text-tertiary shrink-0">二维码指向</span>
          <a
            :href="qrUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="font-mono text-xs a-color-primary hover:underline truncate inline-flex items-center gap-1"
          >
            <span>{{ qrUrl }}</span>
            <ExportOutlined class="text-[11px] shrink-0" />
          </a>
        </div>
        <AButton size="small" :autoInsertSpace="false" @click="copyUrl">
          <template #icon>
            <CheckOutlined v-if="copiedUrl" class="a-color-success" />
            <CopyOutlined v-else />
          </template>
          {{ copiedUrl ? '已复制' : '复制链接' }}
        </AButton>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
        <!-- 左侧：实时高清预览区 -->
        <div class="md:col-span-6 flex flex-col items-center">
          <div
            class="w-full rounded-[8px] border a-border-border-secondary a-bg-fill-quaternary p-4 flex flex-col items-center justify-center"
          >
            <div
              class="relative w-full overflow-hidden rounded-[8px] border a-border-border-secondary bg-white"
              :class="outputMode === 'poster' ? 'max-w-[260px]' : 'max-w-[268px]'"
            >
              <canvas ref="canvasRef" class="block w-full h-auto" />

              <!-- 仅当头像暂未通过代理或 CORS 绘入 Canvas 时，在预览中精确对齐二维码中心叠加 DOM 头像 -->
              <div
                v-if="showDomAvatarFallback"
                class="absolute inset-x-0 flex items-center justify-center pointer-events-none"
                :style="
                  outputMode === 'poster'
                    ? { top: '53.14%', transform: 'translateY(-50%)' }
                    : { top: '50%', transform: 'translateY(-50%)' }
                "
              >
                <div
                  class="bg-white p-1 border border-black/10"
                  :class="avatarShape === 'circle' ? 'rounded-full' : 'rounded-[10px]'"
                >
                  <StreamerAvatar
                    :uid="uid"
                    :avatar="avatar"
                    :avatarManual="avatarManual"
                    :title="displayTitle"
                    :theme="theme"
                    :size="outputMode === 'poster' ? 34 : 46"
                    :shape="avatarShape === 'circle' ? 'circle' : 'square'"
                  />
                </div>
              </div>
            </div>

            <div class="mt-2.5 text-[11px] a-color-text-tertiary text-center leading-relaxed">
              <template v-if="showAvatar && hasAvatarSource && corsAvatarFailed">
                外链头像图床暂不支持跨域写入图片，下载 PNG 将不含中间头像；如需带头像可直接截图保存。
              </template>
              <template v-else-if="showAvatar && hasAvatarSource && corsAvatarImg">
                已嵌入主播头像（H 级 30% 容错），下载 PNG 与预览一致。
              </template>
              <template v-else>H 级高容错生成，支持直播间贴图、宣传图与手机直接扫码。</template>
            </div>
          </div>
        </div>

        <!-- 右侧：个性化样式配置 -->
        <div class="md:col-span-6 space-y-3.5">
          <div>
            <div class="text-xs font-600 a-color-text-secondary mb-1.5">输出形式</div>
            <ASegmented :value="outputMode" :options="outputModeOptions" block @change="handleOutputModeChange" />
          </div>

          <div>
            <div class="text-xs font-600 a-color-text-secondary mb-1.5">码点风格</div>
            <ASegmented :value="dotStyle" :options="dotStyleOptions" block @change="handleDotStyleChange" />
          </div>

          <div>
            <div class="text-xs font-600 a-color-text-secondary mb-1.5">前景色方案</div>
            <ASegmented :value="colorMode" :options="colorModeOptions" block @change="handleColorModeChange" />

            <div v-if="colorMode === 'custom'" class="mt-2 flex items-center gap-2">
              <AColorPicker
                :value="customColor"
                disabledAlpha
                :presets="colorPresets"
                @change="handleCustomColorChange"
              />
              <span class="font-mono text-xs a-color-text-secondary">{{ customColor }}</span>
              <ATag v-if="isLowContrastWarning" color="warning" class="m-0! text-[11px]!">
                <template #icon><WarningOutlined /></template>
                颜色偏浅，建议调深
              </ATag>
            </div>

            <div v-else-if="colorMode === 'theme'" class="mt-2 flex items-center gap-2 text-xs a-color-text-tertiary">
              <span
                class="w-3.5 h-3.5 rounded-[3px] border border-black/15 inline-block shrink-0"
                :style="{ backgroundColor: themeScanColor }"
              />
              <span>基于主播主题色自动优化扫码对比度（{{ themeScanColor }}）</span>
            </div>
          </div>

          <div class="rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary px-3 py-2.5 space-y-2.5">
            <div class="flex items-center justify-between gap-3">
              <div>
                <div class="text-xs font-600 a-color-text">中心嵌入主播头像</div>
                <div class="text-[11px] a-color-text-tertiary mt-0.5">
                  {{ hasAvatarSource ? '自动避让码点并保留白边安全区' : '当前主播暂未配置 UID 或静态头像' }}
                </div>
              </div>
              <ASwitch
                :checked="showAvatar && hasAvatarSource"
                :disabled="!hasAvatarSource"
                size="small"
                @change="(v: unknown) => (showAvatar = Boolean(v))"
              />
            </div>

            <div v-if="showAvatar && hasAvatarSource" class="pt-1 border-t a-border-border-secondary">
              <div class="text-[11px] a-color-text-tertiary mb-1.5">头像裁切形状</div>
              <ASegmented
                :value="avatarShape"
                :options="avatarShapeOptions"
                size="small"
                block
                @change="handleAvatarShapeChange"
              />
            </div>
          </div>

          <div v-if="outputMode === 'poster'">
            <div class="text-xs font-600 a-color-text-secondary mb-1.5">海报底部引导语</div>
            <AInput v-model:value="posterCaption" placeholder="如：扫码打开歌单" :maxlength="24" allowClear />
          </div>

          <div class="pt-1 flex items-center justify-end gap-2">
            <AButton @click="emit('update:open', false)">关闭</AButton>
            <AButton type="primary" :loading="downloading" @click="handleDownloadPng">
              <template #icon><DownloadOutlined /></template>
              下载{{ outputMode === 'poster' ? '海报 PNG' : '二维码 PNG' }}
            </AButton>
          </div>
        </div>
      </div>
    </div>
  </AModal>
</template>
