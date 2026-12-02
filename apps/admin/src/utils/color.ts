import { DEFAULT_THEME, deriveSeed, HEX_COLOR_RE, normalizeHexColor } from '@songlist/shared'

type Rgb = [number, number, number]

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v))
}

export function hexToRgb(hex: string): Rgb {
  let h = hex.replace('#', '').trim()
  if (h.length === 3) {
    h = h
      .split('')
      .map(c => c + c)
      .join('')
  }
  const v = Number.parseInt(h.slice(0, 6), 16)
  if (Number.isNaN(v)) return [22, 119, 255]
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255]
}

function rgbToHex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map(c => Math.round(c).toString(16).padStart(2, '0')).join('')}`.toUpperCase()
}

function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  const k = clamp01(t)
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]
}

function luminance([r, g, b]: Rgb): number {
  const f = (c: number) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}

function contrast(a: Rgb, b: Rgb): number {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (l1! + 0.05) / (l2! + 0.05)
}

const WHITE: Rgb = [255, 255, 255]
const BLACK: Rgb = [0, 0, 0]
const VIEWER_DARK_CARD: Rgb = [22, 27, 40]

function mixUntilContrast(brand: Rgb, target: Rgb, bg: Rgb, min = 4.5): Rgb {
  if (contrast(brand, bg) >= min) return brand
  let lo = 0
  let hi = 1
  let best = target
  for (let i = 0; i < 16; i++) {
    const mid = (lo + hi) / 2
    const candidate = mixRgb(brand, target, mid)
    if (contrast(candidate, bg) >= min) {
      best = candidate
      hi = mid
    } else {
      lo = mid
    }
  }
  return best
}

/** 计算某颜色作为实底时与白色文字的 WCAG 对比度 */
export function contrastWithWhite(hex: string): number {
  return contrast(hexToRgb(hex), WHITE)
}

/** 判断字符串是否为合法 hex 主题色 */
export function isHexColor(raw: string | null | undefined): raw is string {
  return Boolean(raw && HEX_COLOR_RE.test(raw.trim()))
}

/** 观众侧实际生效主题色：未强制时按观众端同源规则 deriveSeed 调整 */
export function previewSeed(theme: string | null | undefined, forced: boolean): string {
  if (!isHexColor(theme)) return DEFAULT_THEME
  const hex = normalizeHexColor(theme.trim()).toUpperCase()
  return forced ? hex : deriveSeed(hex).toUpperCase()
}

/** 用于主播标识条、色块、观众预览按钮的可读强调色 */
export function toStreamerAccent(theme: string | null | undefined): string {
  if (!isHexColor(theme)) return DEFAULT_THEME
  const adjusted = deriveSeed(normalizeHexColor(theme.trim()))
  return adjusted.toUpperCase()
}

/** 观众预览中白字实底按钮色（确保白字对比度 ≥ 4.5，与观众站 --on-brand-bg 同源） */
export function viewerOnBrandBg(theme: string | null | undefined, forced = false): string {
  const seed = previewSeed(theme, forced)
  return rgbToHex(mixUntilContrast(hexToRgb(seed), BLACK, WHITE, 4.5))
}

/** 观众预览中浅底/暗底可读主题文字色（与观众站 --brand-strong 同源） */
export function viewerStrongText(theme: string | null | undefined, dark: boolean, forced = false): string {
  const seed = previewSeed(theme, forced)
  const adjusted = hexToRgb(forced ? deriveSeed(seed) : seed)
  const bg = dark ? VIEWER_DARK_CARD : WHITE
  return rgbToHex(mixUntilContrast(adjusted, dark ? WHITE : BLACK, bg, 4.5))
}

/** 观众预览页面底色（与观众站 src/utils/theme.ts 的 bgBase 算法完全一致） */
export function viewerBgTint(theme: string | null | undefined, dark: boolean, forced = false): string {
  const seed = previewSeed(theme, forced)
  const adjusted = hexToRgb(forced ? deriveSeed(seed) : seed)
  return rgbToHex(dark ? mixRgb(adjusted, BLACK, 0.9) : mixRgb(adjusted, WHITE, 0.9))
}

/** hex + alpha → rgba() */
export function alpha(hex: string, a: number): string {
  const [r, g, b] = hexToRgb(hex)
  return `rgba(${r}, ${g}, ${b}, ${clamp01(a)})`
}

/** Antdv-Next 内置分类预设色板（严格按 design.md 仅用于标签分类着色） */
const ANTD_TAG_COLORS = ['blue', 'purple', 'cyan', 'green', 'magenta', 'orange', 'gold', 'geekblue'] as const
export type AntdPresetTagColor = (typeof ANTD_TAG_COLORS)[number]

/** 根据标签名稳定映射到 Antdv-Next 内置预设标签色（自动适配亮/暗算法） */
export function presetTagColor(key: string): AntdPresetTagColor {
  let hash = 0
  for (const ch of key) hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0
  return ANTD_TAG_COLORS[hash % ANTD_TAG_COLORS.length]!
}
