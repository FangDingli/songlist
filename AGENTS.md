# AGENTS.md

多主播歌单系统（Monorepo）。一套代码同时提供**纯静态观众端展示页**（根目录 `src/`，部署在 Cloudflare，无运行时后端依赖）与**前后端分离管理后台**（`apps/api` + `apps/admin`），采用「后台 SQLite 维护 → 手动发布生成纯静态 JSON/WebP」的读写隔离架构。

> 详细规范、表格布局踩坑与共享预览体系见 [.agents/README.md](.agents/README.md)（按需查阅，勿全量塞入上下文）。

## 仓库结构（Bun Workspaces）

- `src/`：观众端静态站（Vite + Vue 3.5 + UnoCSS + `@songlist/viewer-ui`），端口 `5174`。根路径 `/` 为介绍页（`LandingPage.vue`），`/<主播id>` 渲染对应主播歌单。
- `packages/shared/`（`@songlist/shared`）：纯 TS 共享契约、常量、歌曲标签拆分与主题色算法（零框架依赖）。
- `packages/viewer-ui/`（`@songlist/viewer-ui`）：观众端与管理后台共用的歌单页面壳层（`ViewerSonglistPage.vue`）、歌曲卡片（`ViewerSongCard.vue`）与主题派生变量（`computeViewerThemeVars`），确保观众端与后台预览 100% 一致。
- `apps/api/`（`@songlist/api`）：Bun + Elysia + Drizzle ORM（SQLite）+ Zod + ExcelJS 后端 API，默认端口 `3000`。详见 `BACKEND-REDESIGN.md` 与 `BACKEND-IMPLEMENTATION.md`。
- `apps/admin/`（`@songlist/admin`）：Vue 3.5 + Antdv-Next + `@antdv-next/icons` + UnoCSS 管理后台，端口 `5173`。
- `scripts/`：遗留 CLI 工具与转换脚本（excel / songlist.cc / 2some 导入导出与静态发布脚本）。
- `.agents/`：项目级编码规范（`rules/coding-style.md`）与技术指南（`skills/project-guides/`，含表格布局、预览共享与生产 VPS 运维/部署避坑 `ops-and-deploy.md`）。

## 常用命令

- 开发：`bun run dev`（观众端 5174）/ `bun run dev:api`（后端 3000）/ `bun run dev:admin`（后台 5173）
- 数据库：`bun run db:generate` / `bun run db:migrate` / `bun run db:seed` / `bun run cli:create-admin`
- 校验：`bun run fmt` / `bun run fmt:check` / `bun run lint` / `bun run typecheck` / `bun test`
- 构建：`bun run build`（观众端）/ `bun run build:admin`（管理后台）/ `bun run deploy`

## 核心约定

1. **代码风格**（详见 `.agents/rules/coding-style.md`）：
   - `apps/admin` 中所有 Antdv-Next 组件一律 `PascalCase`（`<AButton>`、`<ATable>`），组件属性与事件一律 `camelCase`（`allowClear`、`dataSource`、`@pressEnter`），`v-model` 保持 `v-model:value` / `v-model:open`。
   - 格式化与 Lint 统一使用 Oxc（`.oxfmtrc.json`、`.oxlintrc.json`）；代码注释与提交信息用中文。
2. **设计体系**：
   - 管理后台遵循 Antdv-Next 设计体系，不覆写成功/警告/错误语义色与中性层，后台主题色切换仅作用于 `ConfigProvider` 的 `colorPrimary` / `colorInfo`，与主播观众端配色完全隔离。
   - 克制圆角、1px 清晰边界，避免大圆角、蓝紫霓虹渐变、卡片 hover 悬浮上移。
3. **表格与虚拟滚动**（详见 `.agents/skills/project-guides/antdv-table-layout.md`）：
   - `SongsPage` 一次拉取全量歌曲并在前端实时筛选，`ATable` 开启 `virtual` 虚拟滚动与容器内部滚动，每列显式声明 `width`，末列 `fixed: 'end'`，单元格严格单行并用 `ATooltip` + `.ellipsis-text` 展示超长文本。
   - 观众端网格维持窗口级虚拟滚动（`CARD_H` 与卡片实际高度严格同步），不使用 `TransitionGroup`。
4. **主播与数据契约**：
   - 观众端数据来源为静态 `streamers/<id>/{config,songs}.json` 与 `streamers.json`（不依赖运行时 API）；本地开发由根 `vite.config.ts` 优先读 `data-publish/`、回退 `data-local/`。
   - `songTags()` / `songLangs()` / `isPaidSong()` 统一复用 `@songlist/shared`（观众端 `src/utils/songs.ts` 保持同语义）。
   - 付费字段统一使用 `paid`（兼容历史 `sc` 读取）；双端背景图支持 `desktop`（宽屏）与 `mobile`（窄屏）独立上传及在线裁剪；头像点击跳转支持按主播配置 `avatarLinkTarget`（`live` 直播间 / `profile` B 站主页），直播间 ID 由管理员在账号管理中维护。
   - 头像加载遵循动态解析（`workers.vrp.moe`）→ 静态 `avatar` → 兜底图标降级链，`avatarManual: true` 跳过动态解析；B 站外链加 `target="_blank" rel="noopener noreferrer"`，图床加 `referrerpolicy="no-referrer"`。
   - 主播 Excel 模板位于 `public/songlist.xlsx`（表头与字段名不可改）；管理后台支持直接导出与导入该模板。
