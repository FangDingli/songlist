import { isBlankOrUnknown, isPaidSong, songLangs, songTags } from './songs'

export type OverlayDirection = 'up' | 'down' | 'left' | 'right'
export type OverlayAlign = 'left' | 'center' | 'right'
export type OverlayHeaderPos = 'top' | 'bottom'
export type OverlayPaidFilter = 'all' | 'free' | 'paid'
export type OverlayBgMode = 'transparent' | 'panel' | 'card'
export type OverlayTextEffect = 'none' | 'shadow' | 'stroke'
export type OverlayFontWeight = 400 | 500 | 600 | 700
export type OverlayCols = 1 | 2 | 3

export interface OverlayConfig {
  /** 滚动方向：up/down 为纵向列表，left/right 为横向跑马灯 */
  dir: OverlayDirection
  /** 滚动速度（px/s） */
  speed: number
  /** 纵向模式列数（1~3，横向模式忽略） */
  cols: OverlayCols
  /** 歌曲项间距（px） */
  gap: number
  /** 容器内边距（px） */
  padding: number
  /** 滚动两端渐隐羽化范围（px，0 表示关闭） */
  fade: number
  /** 歌曲文本对齐方式（仅纵向模式生效） */
  align: OverlayAlign

  /** 是否显示歌手 */
  showSinger: boolean
  /** 是否显示语种标签 */
  showLang: boolean
  /** 是否显示曲风标签 */
  showGenre: boolean
  /** 是否显示付费 / SC 徽标 */
  showPaid: boolean
  /** 是否显示歌单序号 */
  showIndex: boolean
  /** 是否在加载时随机打乱展示顺序 */
  shuffle: boolean
  /** 付费筛选：all 全部 / free 仅免费 / paid 仅付费 */
  paidFilter: OverlayPaidFilter
  /** 按语种筛选（空串为不限） */
  lang: string
  /** 按曲风筛选（空串为不限） */
  genre: string
  /** 固定提示文案（如“点歌发送：点歌 歌名”，空串不显示） */
  header: string
  /** 固定提示文案位置：top 顶部（横向为左侧） / bottom 底部 */
  headerPos: OverlayHeaderPos

  /** 字体名称（空串走系统默认无衬线，可填主播本机安装的字体名） */
  font: string
  /** 歌名字号（px） */
  size: number
  /** 歌手与副信息字号（px） */
  subSize: number
  /** 歌名字重 */
  weight: OverlayFontWeight
  /** 行高倍率 */
  lineHeight: number

  /** 歌名主文字色（#RRGGBB） */
  color: string
  /** 歌手与辅助文字色（#RRGGBB） */
  subColor: string
  /** 强调色（付费徽标与固定提示条，#RRGGBB） */
  accentColor: string
  /** 文字描边粗细（px，0 表示关闭，支持 0.5 步进，可与阴影叠加） */
  strokeWidth: number
  /** 文字描边颜色（#RRGGBB） */
  strokeColor: string
  /** 复杂直播画面下的文字增强方式（shadow 柔和阴影 / none 关闭；兼容历史 stroke 参数） */
  effect: OverlayTextEffect
  /** 阴影颜色（兼容历史描边颜色，#RRGGBB） */
  effectColor: string
  /** 阴影强度（兼容历史描边粗细，px） */
  effectSize: number

  /** 背景表面模式：transparent 纯透明 / panel 整体半透底板 / card 单条半透胶囊 */
  bgMode: OverlayBgMode
  /** 底板颜色（#RRGGBB） */
  bgColor: string
  /** 底板不透明度（0 ~ 100） */
  bgOpacity: number
  /** 底板圆角（px） */
  radius: number
}

export const OVERLAY_LIMITS = {
  speed: { min: 10, max: 200 },
  gap: { min: 0, max: 48 },
  padding: { min: 0, max: 48 },
  fade: { min: 0, max: 120 },
  size: { min: 12, max: 48 },
  subSize: { min: 10, max: 36 },
  lineHeight: { min: 0.8, max: 2.0 },
  strokeWidth: { min: 0, max: 6 },
  effectSize: { min: 1, max: 6 },
  bgOpacity: { min: 0, max: 100 },
  radius: { min: 0, max: 24 },
  headerMaxLen: 80,
  fontMaxLen: 80,
  filterMaxLen: 32
} as const

export const DEFAULT_OVERLAY_CONFIG: OverlayConfig = {
  dir: 'up',
  speed: 36,
  cols: 1,
  gap: 12,
  padding: 12,
  fade: 32,
  align: 'left',

  showSinger: false,
  showLang: false,
  showGenre: false,
  showPaid: true,
  showIndex: false,
  shuffle: false,
  paidFilter: 'all',
  lang: '',
  genre: '',
  header: '',
  headerPos: 'top',

  font: '',
  size: 20,
  subSize: 14,
  weight: 600,
  lineHeight: 1.4,

  color: '#FFFFFF',
  subColor: '#D9E4FF',
  accentColor: '#FB7299',
  strokeWidth: 0,
  strokeColor: '#1F2937',
  effect: 'shadow',
  effectColor: '#000000',
  effectSize: 2,

  bgMode: 'transparent',
  bgColor: '#0F172A',
  bgOpacity: 55,
  radius: 10
}

export interface OverlayPreset {
  id: string
  name: string
  description: string
  patch: Partial<OverlayConfig>
}

export const OVERLAY_PRESETS: readonly OverlayPreset[] = [
  {
    id: 'minimal-transparent',
    name: '极简透明白字',
    description: '纯透明底 + 柔和黑影，百搭各类直播画面',
    patch: {
      dir: 'up',
      cols: 1,
      speed: 36,
      gap: 12,
      fade: 36,
      align: 'left',
      color: '#FFFFFF',
      subColor: '#D9E4FF',
      strokeWidth: 0,
      effect: 'shadow',
      effectColor: '#000000',
      effectSize: 2,
      bgMode: 'transparent'
    }
  },
  {
    id: 'stroke-pop',
    name: '清晰描边醒目',
    description: '深色外描边，高饱和游戏/浅色背景也清晰',
    patch: {
      dir: 'up',
      cols: 1,
      speed: 38,
      gap: 12,
      fade: 28,
      color: '#FFFFFF',
      subColor: '#FFE4EC',
      strokeWidth: 2.5,
      strokeColor: '#1F2937',
      effect: 'none',
      bgMode: 'transparent'
    }
  },
  {
    id: 'dark-panel',
    name: '暗色半透侧栏',
    description: '整体半透明深色底板，阅读最省眼',
    patch: {
      dir: 'up',
      cols: 1,
      speed: 32,
      gap: 10,
      padding: 16,
      fade: 28,
      color: '#F8FAFC',
      subColor: '#CBD5E1',
      strokeWidth: 0,
      effect: 'none',
      bgMode: 'panel',
      bgColor: '#0F172A',
      bgOpacity: 62,
      radius: 12
    }
  },
  {
    id: 'soft-cards',
    name: '柔和胶囊卡片',
    description: '每首歌独立半透明卡片，层次清晰',
    patch: {
      dir: 'up',
      cols: 1,
      speed: 34,
      gap: 10,
      padding: 12,
      fade: 32,
      color: '#FFFFFF',
      subColor: '#E2E8F0',
      strokeWidth: 0,
      effect: 'none',
      bgMode: 'card',
      bgColor: '#1E293B',
      bgOpacity: 65,
      radius: 10
    }
  },
  {
    id: 'bottom-ticker',
    name: '底部横向跑马灯',
    description: '单行横向无缝滚动，适合放直播间底部或顶部',
    patch: {
      dir: 'left',
      cols: 1,
      speed: 64,
      gap: 28,
      padding: 10,
      fade: 48,
      size: 18,
      subSize: 13,
      color: '#FFFFFF',
      subColor: '#E2E8F0',
      strokeWidth: 0,
      effect: 'shadow',
      effectColor: '#000000',
      effectSize: 2,
      bgMode: 'panel',
      bgColor: '#0F172A',
      bgOpacity: 55,
      radius: 8
    }
  }
] as const

export const OVERLAY_FONT_PRESETS: readonly { label: string; value: string }[] = [
  { label: '系统默认无衬线', value: '' },
  { label: '微软雅黑（Windows）', value: 'Microsoft YaHei' },
  { label: '苹方（macOS）', value: 'PingFang SC' },
  { label: '思源黑体（Source Han Sans）', value: 'Source Han Sans SC' },
  { label: '鸿蒙黑体（HarmonyOS Sans）', value: 'HarmonyOS Sans SC' },
  { label: '阿里巴巴普惠体', value: 'Alibaba PuHuiTi 2.0' },
  { label: '幼圆 / 圆体（YouYuan）', value: 'YouYuan' },
  { label: '楷体（KaiTi）', value: 'KaiTi' }
] as const

const VALID_DIRS = new Set<OverlayDirection>(['up', 'down', 'left', 'right'])
const VALID_ALIGNS = new Set<OverlayAlign>(['left', 'center', 'right'])
const VALID_HEADER_POS = new Set<OverlayHeaderPos>(['top', 'bottom'])
const VALID_PAID_FILTERS = new Set<OverlayPaidFilter>(['all', 'free', 'paid'])
const VALID_BG_MODES = new Set<OverlayBgMode>(['transparent', 'panel', 'card'])
const VALID_EFFECTS = new Set<OverlayTextEffect>(['none', 'shadow', 'stroke'])
const VALID_WEIGHTS = new Set<OverlayFontWeight>([400, 500, 600, 700])
const VALID_COLS = new Set<OverlayCols>([1, 2, 3])

function clampNumber(raw: unknown, min: number, max: number, fallback: number, decimals = 0): number {
  const n = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(n)) return fallback
  const clamped = Math.min(max, Math.max(min, n))
  if (decimals <= 0) return Math.round(clamped)
  const factor = 10 ** decimals
  return Math.round(clamped * factor) / factor
}

function parseBool(raw: string | null, fallback: boolean): boolean {
  if (raw === null) return fallback
  const v = raw.trim().toLowerCase()
  if (v === '1' || v === 'true' || v === 'yes') return true
  if (v === '0' || v === 'false' || v === 'no') return false
  return fallback
}

/** 规范化 3/6 位 hex 颜色为大写 #RRGGBB；非法时回退默认值 */
export function normalizeOverlayHex(raw: string | null | undefined, fallback: string): string {
  if (!raw) return fallback
  let clean = raw.trim()
  if (!clean.startsWith('#')) clean = `#${clean}`
  if (/^#[0-9a-f]{3}$/i.test(clean)) {
    const [, r, g, b] = clean
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase()
  }
  if (/^#[0-9a-f]{6}$/i.test(clean)) {
    return clean.toUpperCase()
  }
  return fallback
}

/** 清理自定义字体名称，避免 CSS 注入字符 */
export function sanitizeOverlayFont(raw: string | null | undefined): string {
  if (!raw) return ''
  return raw
    .replace(/[;{}<>\\"'`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, OVERLAY_LIMITS.fontMaxLen)
}

function sanitizeShortText(raw: string | null | undefined, maxLen: number): string {
  if (!raw) return ''
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, maxLen)
}

/** 将 hex 颜色与 0~100 透明度转为 CSS rgba() */
export function hexToRgba(hex: string, opacityPercent: number): string {
  const safeHex = normalizeOverlayHex(hex, '#0F172A')
  const r = Number.parseInt(safeHex.slice(1, 3), 16)
  const g = Number.parseInt(safeHex.slice(3, 5), 16)
  const b = Number.parseInt(safeHex.slice(5, 7), 16)
  const alpha = Math.round(Math.min(100, Math.max(0, opacityPercent))) / 100
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

/** 兼容浏览器 / Node / Bun 的 URLSearchParams 鸭子类型（保持 @songlist/shared 零宿主依赖） */
export interface QueryReadable {
  get(name: string): string | null
}

/** 零宿主依赖的 query 字符串解析器（支持完整 URL、?a=1 或 a=1 格式） */
function toQueryReader(input: string | QueryReadable): QueryReadable {
  if (typeof input !== 'string') return input
  const map = new Map<string, string>()
  let raw = input.trim()
  if (!raw) return { get: () => null }

  const hashIdx = raw.indexOf('#')
  if (hashIdx >= 0) raw = raw.slice(0, hashIdx)

  const qIdx = raw.indexOf('?')
  if (qIdx >= 0) {
    raw = raw.slice(qIdx + 1)
  } else if (/^https?:\/\//i.test(raw)) {
    // 完整 URL 且不含 ? 时无任何参数
    return { get: () => null }
  }

  for (const pair of raw.split('&')) {
    if (!pair) continue
    const eqIdx = pair.indexOf('=')
    const rawKey = eqIdx >= 0 ? pair.slice(0, eqIdx) : pair
    const rawVal = eqIdx >= 0 ? pair.slice(eqIdx + 1) : ''
    try {
      const key = decodeURIComponent(rawKey.replace(/\+/g, ' '))
      const val = decodeURIComponent(rawVal.replace(/\+/g, ' '))
      if (!map.has(key)) map.set(key, val)
    } catch {
      if (!map.has(rawKey)) map.set(rawKey, rawVal)
    }
  }
  return { get: (k: string) => map.get(k) ?? null }
}

/** 将完整或局部配置收敛为合法的 OverlayConfig */
export function normalizeOverlayConfig(partial: Partial<OverlayConfig>): OverlayConfig {
  const d = DEFAULT_OVERLAY_CONFIG
  const dir = partial.dir && VALID_DIRS.has(partial.dir) ? partial.dir : d.dir
  const align = partial.align && VALID_ALIGNS.has(partial.align) ? partial.align : d.align
  const headerPos = partial.headerPos && VALID_HEADER_POS.has(partial.headerPos) ? partial.headerPos : d.headerPos
  const paidFilter =
    partial.paidFilter && VALID_PAID_FILTERS.has(partial.paidFilter) ? partial.paidFilter : d.paidFilter
  const bgMode = partial.bgMode && VALID_BG_MODES.has(partial.bgMode) ? partial.bgMode : d.bgMode
  const effect = partial.effect && VALID_EFFECTS.has(partial.effect) ? partial.effect : d.effect
  const weightNum = Number(partial.weight) as OverlayFontWeight
  const weight = VALID_WEIGHTS.has(weightNum) ? weightNum : d.weight
  const colsNum = Number(partial.cols) as OverlayCols
  const cols = VALID_COLS.has(colsNum) ? colsNum : d.cols

  return {
    dir,
    speed: clampNumber(partial.speed, OVERLAY_LIMITS.speed.min, OVERLAY_LIMITS.speed.max, d.speed),
    cols,
    gap: clampNumber(partial.gap, OVERLAY_LIMITS.gap.min, OVERLAY_LIMITS.gap.max, d.gap),
    padding: clampNumber(partial.padding, OVERLAY_LIMITS.padding.min, OVERLAY_LIMITS.padding.max, d.padding),
    fade: clampNumber(partial.fade, OVERLAY_LIMITS.fade.min, OVERLAY_LIMITS.fade.max, d.fade),
    align,

    showSinger: typeof partial.showSinger === 'boolean' ? partial.showSinger : d.showSinger,
    showLang: typeof partial.showLang === 'boolean' ? partial.showLang : d.showLang,
    showGenre: typeof partial.showGenre === 'boolean' ? partial.showGenre : d.showGenre,
    showPaid: typeof partial.showPaid === 'boolean' ? partial.showPaid : d.showPaid,
    showIndex: typeof partial.showIndex === 'boolean' ? partial.showIndex : d.showIndex,
    shuffle: typeof partial.shuffle === 'boolean' ? partial.shuffle : d.shuffle,
    paidFilter,
    lang: sanitizeShortText(partial.lang, OVERLAY_LIMITS.filterMaxLen),
    genre: sanitizeShortText(partial.genre, OVERLAY_LIMITS.filterMaxLen),
    header: sanitizeShortText(partial.header, OVERLAY_LIMITS.headerMaxLen),
    headerPos,

    font: sanitizeOverlayFont(partial.font),
    size: clampNumber(partial.size, OVERLAY_LIMITS.size.min, OVERLAY_LIMITS.size.max, d.size),
    subSize: clampNumber(partial.subSize, OVERLAY_LIMITS.subSize.min, OVERLAY_LIMITS.subSize.max, d.subSize),
    weight,
    lineHeight: clampNumber(
      partial.lineHeight,
      OVERLAY_LIMITS.lineHeight.min,
      OVERLAY_LIMITS.lineHeight.max,
      d.lineHeight,
      2
    ),

    color: normalizeOverlayHex(partial.color, d.color),
    subColor: normalizeOverlayHex(partial.subColor, d.subColor),
    accentColor: normalizeOverlayHex(partial.accentColor, d.accentColor),
    strokeWidth: clampNumber(
      partial.strokeWidth,
      OVERLAY_LIMITS.strokeWidth.min,
      OVERLAY_LIMITS.strokeWidth.max,
      d.strokeWidth,
      1
    ),
    strokeColor: normalizeOverlayHex(partial.strokeColor, d.strokeColor),
    effect,
    effectColor: normalizeOverlayHex(partial.effectColor, d.effectColor),
    effectSize: clampNumber(
      partial.effectSize,
      OVERLAY_LIMITS.effectSize.min,
      OVERLAY_LIMITS.effectSize.max,
      d.effectSize
    ),

    bgMode,
    bgColor: normalizeOverlayHex(partial.bgColor, d.bgColor),
    bgOpacity: clampNumber(partial.bgOpacity, OVERLAY_LIMITS.bgOpacity.min, OVERLAY_LIMITS.bgOpacity.max, d.bgOpacity),
    radius: clampNumber(partial.radius, OVERLAY_LIMITS.radius.min, OVERLAY_LIMITS.radius.max, d.radius)
  }
}

/** 从 URL / query 字符串解析滚动歌单配置（严格校验并回退默认值） */
export function parseOverlayConfig(input: string | QueryReadable): OverlayConfig {
  const params = toQueryReader(input)
  const d = DEFAULT_OVERLAY_CONFIG
  const get = (k: string) => params.get(k)

  return normalizeOverlayConfig({
    dir: (get('dir') ?? undefined) as OverlayDirection | undefined,
    speed: get('speed') !== null ? Number(get('speed')) : d.speed,
    cols: get('cols') !== null ? (Number(get('cols')) as OverlayCols) : d.cols,
    gap: get('gap') !== null ? Number(get('gap')) : d.gap,
    padding: get('pad') !== null ? Number(get('pad')) : d.padding,
    fade: get('fade') !== null ? Number(get('fade')) : d.fade,
    align: (get('align') ?? undefined) as OverlayAlign | undefined,

    showSinger: parseBool(get('singer'), d.showSinger),
    showLang: parseBool(get('showLang'), d.showLang),
    showGenre: parseBool(get('showGenre'), d.showGenre),
    showPaid: parseBool(get('showPaid'), d.showPaid),
    showIndex: parseBool(get('idx'), d.showIndex),
    shuffle: parseBool(get('shuffle'), d.shuffle),
    paidFilter: (get('paid') ?? undefined) as OverlayPaidFilter | undefined,
    lang: get('lang') ?? d.lang,
    genre: get('genre') ?? d.genre,
    header: get('header') ?? d.header,
    headerPos: (get('headerPos') ?? undefined) as OverlayHeaderPos | undefined,

    font: get('font') ?? d.font,
    size: get('size') !== null ? Number(get('size')) : d.size,
    subSize: get('subSize') !== null ? Number(get('subSize')) : d.subSize,
    weight: get('weight') !== null ? (Number(get('weight')) as OverlayFontWeight) : d.weight,
    lineHeight: get('lh') !== null ? Number(get('lh')) : d.lineHeight,

    color: get('color') ?? d.color,
    subColor: get('subColor') ?? d.subColor,
    accentColor: get('accent') ?? d.accentColor,
    strokeWidth: get('stroke') !== null ? Number(get('stroke')) : d.strokeWidth,
    strokeColor: get('strokeColor') ?? d.strokeColor,
    effect: (get('effect') ?? undefined) as OverlayTextEffect | undefined,
    effectColor: get('effectColor') ?? d.effectColor,
    effectSize: get('effectSize') !== null ? Number(get('effectSize')) : d.effectSize,

    bgMode: (get('bg') ?? undefined) as OverlayBgMode | undefined,
    bgColor: get('bgColor') ?? d.bgColor,
    bgOpacity: get('bgAlpha') !== null ? Number(get('bgAlpha')) : d.bgOpacity,
    radius: get('radius') !== null ? Number(get('radius')) : d.radius
  })
}

/** 将配置编码为紧凑 query 字符串（不含前导 ?，仅输出与默认值不同的项） */
export function encodeOverlayConfig(input: Partial<OverlayConfig>): string {
  const cfg = normalizeOverlayConfig(input)
  const d = DEFAULT_OVERLAY_CONFIG
  const pairs: string[] = []

  const setIfDiff = <K extends keyof OverlayConfig>(
    key: string,
    field: K,
    serialize?: (v: OverlayConfig[K]) => string
  ) => {
    if (cfg[field] !== d[field]) {
      const val = serialize ? serialize(cfg[field]) : String(cfg[field])
      pairs.push(`${encodeURIComponent(key)}=${encodeURIComponent(val)}`)
    }
  }
  const boolStr = (v: boolean) => (v ? '1' : '0')

  setIfDiff('dir', 'dir')
  setIfDiff('speed', 'speed')
  // 横向模式下 cols 与 align 无意义，省略以保持 URL 精简
  if (cfg.dir === 'up' || cfg.dir === 'down') {
    setIfDiff('cols', 'cols')
    setIfDiff('align', 'align')
  }
  setIfDiff('gap', 'gap')
  setIfDiff('pad', 'padding')
  setIfDiff('fade', 'fade')

  setIfDiff('singer', 'showSinger', boolStr)
  setIfDiff('showLang', 'showLang', boolStr)
  setIfDiff('showGenre', 'showGenre', boolStr)
  setIfDiff('showPaid', 'showPaid', boolStr)
  setIfDiff('idx', 'showIndex', boolStr)
  setIfDiff('shuffle', 'shuffle', boolStr)
  setIfDiff('paid', 'paidFilter')
  setIfDiff('lang', 'lang')
  setIfDiff('genre', 'genre')
  setIfDiff('header', 'header')
  if (cfg.header) {
    setIfDiff('headerPos', 'headerPos')
  }

  setIfDiff('font', 'font')
  setIfDiff('size', 'size')
  setIfDiff('subSize', 'subSize')
  setIfDiff('weight', 'weight')
  setIfDiff('lh', 'lineHeight')

  setIfDiff('color', 'color')
  setIfDiff('subColor', 'subColor')
  setIfDiff('accent', 'accentColor')
  setIfDiff('stroke', 'strokeWidth')
  if (cfg.strokeWidth > 0) {
    setIfDiff('strokeColor', 'strokeColor')
  }
  setIfDiff('effect', 'effect')
  if (cfg.effect !== 'none') {
    setIfDiff('effectColor', 'effectColor')
    setIfDiff('effectSize', 'effectSize')
  }

  setIfDiff('bg', 'bgMode')
  if (cfg.bgMode !== 'transparent') {
    setIfDiff('bgColor', 'bgColor')
    setIfDiff('bgAlpha', 'bgOpacity')
    setIfDiff('radius', 'radius')
  }

  return pairs.join('&')
}

/** 拼接完整的 OBS 滚动歌单 URL */
export function buildOverlayUrl(origin: string, streamerId: string, config: Partial<OverlayConfig>): string {
  const base = origin.replace(/\/+$/, '')
  const encodedId = encodeURIComponent(streamerId.trim())
  const query = encodeOverlayConfig(config)
  return query ? `${base}/${encodedId}/overlay?${query}` : `${base}/${encodedId}/overlay`
}

/** 是否为横向滚动模式 */
export function isHorizontalOverlay(dir: OverlayDirection): boolean {
  return dir === 'left' || dir === 'right'
}

/** 根据布局配置给出建议的 OBS 浏览器源宽高 */
export function getOverlayRecommendedSize(
  config: Pick<OverlayConfig, 'dir' | 'cols'> & Partial<Pick<OverlayConfig, 'header' | 'headerPos'>>
): { width: number; height: number } {
  if (isHorizontalOverlay(config.dir)) {
    const hasBottomHeader = Boolean(config.header?.trim()) && config.headerPos === 'bottom'
    return { width: 1280, height: hasBottomHeader ? 112 : 76 }
  }
  if (config.cols === 2) return { width: 640, height: 680 }
  if (config.cols === 3) return { width: 920, height: 680 }
  return { width: 380, height: 680 }
}

/** 歌曲筛选接口（与观众端和后台歌曲结构兼容） */
export interface OverlayFilterableSong {
  title: string
  singer?: string | null
  lang?: string | null
  genre?: string | null
  sc?: string | number | null
  paid?: string | null
}

/** 按滚动歌单配置筛选歌曲（双端复用，保证预览与 OBS 一致） */
export function filterOverlaySongs<T extends OverlayFilterableSong>(
  songs: readonly T[],
  config: Pick<OverlayConfig, 'paidFilter' | 'lang' | 'genre'>
): T[] {
  const targetLang = config.lang.trim()
  const targetGenre = config.genre.trim()

  return songs.filter(song => {
    if (config.paidFilter === 'paid' && !isPaidSong(song)) return false
    if (config.paidFilter === 'free' && isPaidSong(song)) return false

    if (targetLang) {
      const langs = songLangs(song).filter(l => !isBlankOrUnknown(l))
      if (!langs.includes(targetLang)) return false
    }

    if (targetGenre) {
      const genres = songTags(song).filter(g => !isBlankOrUnknown(g))
      if (!genres.includes(targetGenre)) return false
    }

    return true
  })
}
