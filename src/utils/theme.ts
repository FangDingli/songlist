import { DEFAULT_THEME } from '@/config'
import { deriveSeed } from '../../scripts/lib/theme-seed.mjs'

type Rgb = [number, number, number]

const HEX_RE = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i

/** 解析 3/4/6/8 位 hex 为 RGB（带 alpha 的 4/8 位忽略 alpha 位，不误移通道） */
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
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255]
}

function roundRgb(rgb: Rgb): Rgb {
  return [Math.round(rgb[0]), Math.round(rgb[1]), Math.round(rgb[2])]
}

function triplet(rgb: Rgb): string {
  return roundRgb(rgb).join(' ')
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
  return (l1 + 0.05) / (l2 + 0.05)
}

const WHITE: Rgb = [255, 255, 255]
const BLACK: Rgb = [0, 0, 0]
const DARK_CARD: Rgb = [22, 27, 40] // #161B28 与 tokens.css .dark --bg-card 一致

/**
 * 向目标色 target 混合直到与所有参考背景 bgs 的最低对比度达标。
 * 先检查原色(t=0)避免对已达标颜色过度调整，再用二分查找最小混合比例并按取整后的实际 RGB 校验。
 */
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

/** 向黑色混合直到与所有背景对比达标,返回最浅的达标色 */
function darkenUntil(brand: Rgb, bgs: Rgb[], min = 4.5): Rgb {
  return mixUntilContrast(brand, BLACK, bgs, min)
}

/** 向白色混合直到与所有背景对比达标,返回最深的达标色 */
function lightenUntil(brand: Rgb, bgs: Rgb[], min = 4.5): Rgb {
  return mixUntilContrast(brand, WHITE, bgs, min)
}

/**
 * 把主播主题色应用到 documentElement 行内样式(覆盖 tokens.css 的 :root/.dark)。
 * 只需一个种子色:品牌紫上的文字色、浅底可读文字色、页面底色/过渡层均自动派生,
 * 并保证 WCAG AA(≥4.5:1);未配置主题时清除行内样式,回落到 tokens.css 默认值。
 *
 * forced(强制指定主题色):主色与品牌实底按原色展示,其余梯度色
 * (可读文字色/页面底色/过渡层)仍基于适合性调整后的色派生——
 * 原色过浅时直接做底/文字会发虚,调整色保证这些衍生色有足够分量。
 */
export function applyStreamerTheme(theme: string | undefined, dark: boolean, forced = false): void {
  const root = document.documentElement

  // 未配置或格式非法时使用默认种子色,派生逻辑与自定义主题完全一致
  const seed = theme && HEX_RE.test(theme.trim()) ? theme.trim() : DEFAULT_THEME
  // 非强制:brand 即种子色(转换脚本已做过适合性调整);强制:主色用原色
  const adjusted = hexToRgb(forced ? deriveSeed(seed) : seed)
  const brand = forced ? hexToRgb(seed) : adjusted

  // 主色填充/装饰
  root.style.setProperty('--brand', triplet(brand))

  // 可读文字色需同时在卡片底(--bg-card)与软底(--brand-soft = brand 12% 叠在卡片上)达标
  const cardBg = dark ? DARK_CARD : WHITE
  const softBg = roundRgb(mix(cardBg, brand, 0.12))
  const strong = dark ? lightenUntil(adjusted, [cardBg, softBg]) : darkenUntil(adjusted, [cardBg, softBg])
  root.style.setProperty('--brand-strong', triplet(strong))

  // 品牌色填充上的文字:一律白字;白字对比不足 4.5 时把该填充底压深到达标
  // (--on-brand-bg 仅用于品牌实底场景,如选中的筛选标签,不影响 --brand 本身)
  root.style.setProperty('--on-brand', triplet(WHITE))
  const onBrandBg = darkenUntil(brand, [WHITE], 4.5)
  root.style.setProperty('--on-brand-bg', triplet(onBrandBg))

  // 页面底与过渡层:向品牌色同源调浅/调暗,让整个页面染上主播色调
  const bgBase = dark ? mix(adjusted, BLACK, 0.9) : mix(adjusted, WHITE, 0.9)
  root.style.setProperty('--bg-base', triplet(bgBase))
  root.style.setProperty('--bg-scrim', triplet(dark ? mix(adjusted, BLACK, 0.94) : mix(adjusted, WHITE, 0.92)))

  setThemeColor(`rgb(${triplet(bgBase)})`)
}

function setThemeColor(color: string): void {
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color)
}
