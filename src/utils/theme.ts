import { applyViewerThemeToRoot } from '@songlist/viewer-ui'

/**
 * 把主播主题色应用到 documentElement 行内样式（由 @songlist/viewer-ui 统一派生，
 * 保证观众端页面与管理后台实时预览 100% 同源）。
 */
export function applyStreamerTheme(theme: string | undefined, dark: boolean, forced = false): void {
  applyViewerThemeToRoot(theme, dark, forced)
}
