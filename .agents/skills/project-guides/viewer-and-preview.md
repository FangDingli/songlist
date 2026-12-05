# 观众端页面与后台实时预览共享体系

## 为什么抽出 `@songlist/viewer-ui`

此前观众站（`src/`）与管理后台（`apps/admin`）各自手写歌曲卡片和配色预览，导致样式长期漂移、双边对不上。
现在通过独立工作区包 `packages/viewer-ui`（包名 `@songlist/viewer-ui`）统一维护：

- `computeViewerThemeVars(theme, dark, forced)`：唯一主题色派生源（遵循 WCAG AA ≥ 4.5:1），既可写到 `:root`（观众站 / 全页预览），也可直接绑定为局部容器 `:style`（`SettingsPage` 与 `SongEditorModal` 内嵌预览）。
- `ViewerSongCard.vue`：唯一歌曲卡片组件，同时服务于：
  1. 观众端虚拟滚动网格（`src/App.vue`）；
  2. 后台新标签页完整预览（`apps/admin/src/pages/PreviewPage.vue`）；
  3. 站点配置页实时预览卡（`apps/admin/src/pages/SettingsPage.vue`）；
  4. 歌曲编辑弹窗实时预览卡（`apps/admin/src/components/SongEditorModal.vue`）。
- `ViewerSonglistPage.vue`：完整观众端歌单页壳层（背景层、桌面侧栏/唱片机、移动端顶栏与吸顶筛选条、窗口级虚拟滚动网格、随机点歌/打乱顺序、Toast 提示、可选预览插槽与头像点击跳转 `avatarLinkTarget`）。

## 双端背景图与草稿预览链路

- 后端 `background_images` 按 `slot`（`desktop` / `mobile` / 兼容旧 `both`）独立管理宽屏与窄屏背景图。
- 管理后台通过 `GET /api/streamers/:id/backgrounds/file/:variant` 鉴权读取未发布背景图，用于：
  1. 站点配置页双端缩略图展示；
  2. 宽屏图在线裁剪为窄屏背景图（`ImageCropModal.vue`）；
  3. 完整草稿预览接口 `GET /api/streamers/:id/preview` 返回的背景图地址。
- 点击「预览」会打开新标签页 `/preview/streamers/:id`（位于 `AdminLayout` 之外），拉取最新数据库草稿（并支持从 `sessionStorage` 叠加 `SettingsPage` 尚未保存的表单改动）。
