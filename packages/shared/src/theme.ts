const HEX_SEED_RE = /^([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '').trim()
  let rgbHex = h
  if (h.length === 3 || h.length === 4) {
    rgbHex = h
      .slice(0, 3)
      .split('')
      .map((c) => c + c)
      .join('')
  } else if (h.length === 8) {
    rgbHex = h.slice(0, 6)
  }
  const v = Number.parseInt(rgbHex, 16)
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255]
}

function rgbToHsl([r, g, b]: [number, number, number]): [number, number, number] {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h = 0
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6
  else if (max === gn) h = ((bn - rn) / d + 2) / 6
  else h = ((rn - gn) / d + 4) / 6
  return [h, s, l]
}

function hslToHex([h, s, l]: [number, number, number]): string {
  const hue = (v: number) => {
    const n = ((v % 1) + 1) % 1
    if (n < 1 / 6) return n * 6
    if (n < 1 / 2) return 1
    if (n < 2 / 3) return (2 / 3 - n) * 6
    return 0
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const rgb = [hue(h + 1 / 3), hue(h), hue(h - 1 / 3)].map((v) =>
    Math.round((p + (q - p) * v) * 255),
  )
  return `#${rgb.map((c) => c.toString(16).padStart(2, '0')).join('')}`
}

/**
 * 主题色种子适合性调整（与 scripts/lib/theme-seed.mjs 同源）：
 * 近中性色（饱和度 < 0.15）保持原样；其余提升饱和度至 >= 0.5、亮度限制在 0.45~0.62。
 */
export function deriveSeed(color: string): string {
  const cleaned = color.replace('#', '').trim()
  if (!HEX_SEED_RE.test(cleaned)) return color.trim()
  const [h, s, l] = rgbToHsl(hexToRgb(color))
  if (s < 0.15) return normalizeHexColor(color)
  return hslToHex([h, Math.max(s, 0.5), Math.min(0.62, Math.max(0.45, l))])
}

/** 统一输出带 # 前缀的 hex 字符串 */
export function normalizeHexColor(color: string): string {
  const trimmed = color.trim()
  return trimmed.startsWith('#') ? trimmed : `#${trimmed}`
}
