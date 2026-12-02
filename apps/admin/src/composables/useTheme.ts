import { HEX_COLOR_RE, normalizeHexColor } from '@songlist/shared'
import { computed, ref, watchEffect } from 'vue'

export type ThemeMode = 'light' | 'dark' | 'system'

export interface AdminThemePreset {
  name: string
  hex: string
}

export const DEFAULT_ADMIN_PRIMARY = '#1677FF'

/** 后台界面预设主题色（基于 Antdv-Next 色板体系，仅控制管理后台外观，不影响主播观众端配色） */
export const ADMIN_THEME_PRESETS: readonly AdminThemePreset[] = [
  { name: '拂晓蓝', hex: '#1677FF' },
  { name: '极客蓝', hex: '#2F54EB' },
  { name: '青碧', hex: '#0D9488' },
  { name: '翡翠绿', hex: '#16A34A' },
  { name: '酱紫', hex: '#722ED1' },
  { name: '洋红', hex: '#EB2F96' },
  { name: '火山红', hex: '#FA541C' },
  { name: '暖琥珀', hex: '#D97706' }
]

const MODE_STORAGE_KEY = 'songlist-admin:theme'
const PRIMARY_STORAGE_KEY = 'songlist-admin:primary-color'

function readStoredMode(): ThemeMode {
  if (typeof window === 'undefined') return 'system'
  try {
    const v = window.localStorage.getItem(MODE_STORAGE_KEY)
    if (v === 'light' || v === 'dark' || v === 'system') return v
  } catch {
    /* 隐私模式忽略 */
  }
  return 'system'
}

function readStoredPrimary(): string {
  if (typeof window === 'undefined') return DEFAULT_ADMIN_PRIMARY
  try {
    const raw = window.localStorage.getItem(PRIMARY_STORAGE_KEY)?.trim()
    if (raw && HEX_COLOR_RE.test(raw)) {
      return normalizeHexColor(raw).toUpperCase()
    }
  } catch {
    /* 隐私模式忽略 */
  }
  return DEFAULT_ADMIN_PRIMARY
}

const mediaQuery =
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null

const systemDark = ref(Boolean(mediaQuery?.matches))
if (mediaQuery) {
  mediaQuery.addEventListener('change', e => {
    systemDark.value = e.matches
  })
}

export const themeMode = ref<ThemeMode>(readStoredMode())
export const themePrimary = ref<string>(readStoredPrimary())

export const isDark = computed(() => (themeMode.value === 'system' ? systemDark.value : themeMode.value === 'dark'))
export const isDefaultPrimary = computed(() => themePrimary.value.toUpperCase() === DEFAULT_ADMIN_PRIMARY)

watchEffect(() => {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  const dark = isDark.value
  root.classList.toggle('dark', dark)
  root.style.colorScheme = dark ? 'dark' : 'light'
})

export function setThemeMode(mode: ThemeMode): void {
  themeMode.value = mode
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(MODE_STORAGE_KEY, mode)
  } catch {
    /* 忽略 */
  }
}

export function toggleTheme(): void {
  setThemeMode(isDark.value ? 'light' : 'dark')
}

export function setThemePrimary(raw: string): boolean {
  const trimmed = raw.trim()
  if (!HEX_COLOR_RE.test(trimmed)) return false
  const normalized = normalizeHexColor(trimmed).toUpperCase()
  themePrimary.value = normalized
  if (typeof window !== 'undefined') {
    try {
      if (normalized === DEFAULT_ADMIN_PRIMARY) {
        window.localStorage.removeItem(PRIMARY_STORAGE_KEY)
      } else {
        window.localStorage.setItem(PRIMARY_STORAGE_KEY, normalized)
      }
    } catch {
      /* 忽略 */
    }
  }
  return true
}

export function resetThemePrimary(): void {
  setThemePrimary(DEFAULT_ADMIN_PRIMARY)
}
