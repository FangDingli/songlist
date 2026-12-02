import { computed, ref, watchEffect } from 'vue'

export type ThemeMode = 'light' | 'dark' | 'system'

const MODE_STORAGE_KEY = 'songlist-admin:theme'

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

export const isDark = computed(() => (themeMode.value === 'system' ? systemDark.value : themeMode.value === 'dark'))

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
