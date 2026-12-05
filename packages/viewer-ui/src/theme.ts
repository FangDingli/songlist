import { DEFAULT_THEME, deriveSeed } from '@songlist/shared'

type Rgb = [number, number, number]

const HEX_RE = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
const WHITE: Rgb = [255, 255, 255]
const BLACK: Rgb = [0, 0, 0]
const DARK_CARD: Rgb = [21, 26, 42] // 深邃靛蓝夜色玻璃底

function hexToRgb(hex: string): Rgb {
  const h = hex.replace('#', '').trim()
  let rgbHex = h
  if (h.length === 3 || h.length === 4) {
    rgbHex = h
      .slice(0, 3)
      .split('')
      .map(c => c + c)
      .join('')
  } else if (h.length === 8) {
    rgbHex = h.slice(0, 6)
  }
  const v = Number.parseInt(rgbHex, 16)
  if (Number.isNaN(v)) return [22, 119, 255]
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255]
}

function roundRgb(rgb: Rgb): Rgb {
  return [Math.round(rgb[0]), Math.round(rgb[1]), Math.round(rgb[2])]
}

function triplet(rgb: Rgb): string {
  return roundRgb(rgb).join(' ')
}

function rgbToHex(rgb: Rgb): string {
  return (
    '#' +
    roundRgb(rgb)
      .map(c => Math.max(0, Math.min(255, c)).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  )
}

function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
}

function luminance(rgb: Rgb): number {
  const f = (c: number) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2])
}

function contrast(a: Rgb, b: Rgb): number {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (l1! + 0.05) / (l2! + 0.05)
}

function mixUntilContrast(brand: Rgb, target: Rgb, bgs: Rgb[], min = 4.5): Rgb {
  const passes = (rgb: Rgb) => bgs.every(bg => contrast(rgb, bg) >= min)
  const initial = roundRgb(brand)
  if (passes(initial)) return initial

  let lo = 0
  let hi = 1
  let best = roundRgb(target)
  for (let i = 0; i < 16; i++) {
    const mid = (lo + hi) / 2
    const candidate = roundRgb(mix(brand, target, mid))
    if (passes(candidate)) {
      best = candidate
      hi = mid
    } else {
      lo = mid
    }
  }
  return best
}

export interface ViewerThemeComputed {
  vars: Record<string, string>
  themeColor: string
  /** 实际生效的品牌主色（hex，强制原色时为输入色，否则为可读性自动微调后的色） */
  brand: string
  /** 品牌实底（保证白字 WCAG AA 对比度的 rgb 字符串） */
  onBrandBg: string
  /** 品牌可读文字色（保证在卡片底色上 WCAG AA 对比度的 rgb 字符串） */
  brandStrong: string
  /** 页面整体底色（rgb 字符串） */
  bgBase: string
}

/**
 * 观众端统一主题色派生算法（供真实观众站、全页预览、站点配置与歌曲编辑内嵌预览共用）。
 * 保证 WCAG AA（≥ 4.5:1）文字可读性，同时营造通透柔和的柔光磨砂氛围。
 */
export function computeViewerTheme(
  theme: string | null | undefined,
  dark: boolean,
  forced = false
): ViewerThemeComputed {
  const seed = theme && HEX_RE.test(theme.trim()) ? theme.trim() : DEFAULT_THEME
  // 无论是否强制原色，可读文字与氛围底色都基于适合性微调后的种子色派生；
  // 未开启 forced 时，品牌主色本身也使用微调色，开启 forced 后保留用户原色作为主色。
  const adjusted = hexToRgb(deriveSeed(seed))
  const brand = forced ? hexToRgb(seed) : adjusted

  const cardBg = dark ? DARK_CARD : WHITE
  const softBg = roundRgb(mix(cardBg, brand, 0.14))
  const strong = dark
    ? mixUntilContrast(adjusted, WHITE, [cardBg, softBg], 4.5)
    : mixUntilContrast(adjusted, BLACK, [cardBg, softBg], 4.5)

  const onBrandBg = mixUntilContrast(brand, BLACK, [WHITE], 4.5)
  // 亮色底保留柔和梦幻的主题染色（与纯白玻璃卡片拉开清透层次）；暗色底取深邃微染夜空蓝黑
  const bgBase = dark ? mix(adjusted, [10, 14, 24], 0.9) : mix(adjusted, [242, 246, 254], 0.87)
  const bgScrim = dark ? mix(adjusted, [8, 12, 22], 0.92) : mix(adjusted, [244, 247, 255], 0.88)

  const brandTriplet = triplet(brand)
  const strongTriplet = triplet(strong)
  const onBrandTriplet = triplet(WHITE)
  const onBrandBgTriplet = triplet(onBrandBg)
  const bgBaseTriplet = triplet(bgBase)
  const bgCardTriplet = triplet(cardBg)
  const bgScrimTriplet = triplet(bgScrim)

  const vars: Record<string, string> = {
    /* 新版观众端通透玻璃视觉变量 */
    '--v-brand': brandTriplet,
    '--v-brand-strong': strongTriplet,
    '--v-on-brand': onBrandTriplet,
    '--v-on-brand-bg': onBrandBgTriplet,
    '--v-bg-base': bgBaseTriplet,
    '--v-bg-card': bgCardTriplet,
    '--v-bg-subtle': dark ? '30 37 56' : '241 245 251',
    '--v-bg-scrim': bgScrimTriplet,
    '--v-bg-scrim-a': dark ? '0.52' : '0.40',
    '--v-panel-alpha': dark ? '0.84' : '0.88',
    '--v-card-alpha': dark ? '0.86' : '0.92',
    '--v-glass-border': dark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(255, 255, 255, 0.82)',
    '--v-glass-highlight': dark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(255, 255, 255, 0.92)',
    '--v-card-border': dark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(255, 255, 255, 0.88)',
    '--v-text-primary': dark ? '236 240 248' : '26 32 44',
    '--v-text-secondary': dark ? '164 174 192' : '90 100 118',
    '--v-text-tertiary': dark ? '118 129 148' : '136 146 164',
    '--v-border': dark ? '54 63 86' : '220 227 238',
    '--v-paid-ring': dark ? '251 146 60' : '244 63 94',
    '--v-paid-fg': dark ? '#FDE68A' : '#E11D48',
    '--v-paid-bg': dark ? 'rgba(251, 146, 60, 0.18)' : 'rgba(244, 63, 94, 0.10)',
    '--v-paid-border': dark ? 'rgba(251, 191, 36, 0.34)' : 'rgba(244, 63, 94, 0.24)',
    '--v-bili-fg': dark ? '#FF94B4' : '#EC4899',
    '--v-bili-bg': dark ? 'rgba(251, 114, 153, 0.18)' : 'rgba(251, 114, 153, 0.12)',
    '--v-bili-border': dark ? 'rgba(251, 114, 153, 0.34)' : 'rgba(251, 114, 153, 0.24)',

    /* 同步旧版 tokens.css 语义变量，保证 QrModal / SonglistImageModal / LandingPage 兼容 */
    '--brand': brandTriplet,
    '--brand-strong': strongTriplet,
    '--on-brand': onBrandTriplet,
    '--on-brand-bg': onBrandBgTriplet,
    '--bg-base': bgBaseTriplet,
    '--bg-card': bgCardTriplet,
    '--bg-scrim': bgScrimTriplet
  }

  return {
    vars,
    themeColor: `rgb(${bgBaseTriplet})`,
    brand: rgbToHex(brand),
    onBrandBg: `rgb(${onBrandBgTriplet})`,
    brandStrong: `rgb(${strongTriplet})`,
    bgBase: `rgb(${bgBaseTriplet})`
  }
}

export function applyViewerThemeToRoot(theme: string | null | undefined, dark: boolean, forced = false): void {
  if (typeof document === 'undefined') return
  const { vars, themeColor } = computeViewerTheme(theme, dark, forced)
  const root = document.documentElement
  for (const [k, v] of Object.entries(vars)) {
    root.style.setProperty(k, v)
  }
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', themeColor)
}
