# 编码风格与工程规范（Coding Style）

## 技术栈分层

- **观众端**（根目录 `src/`）：Vite 8 + Vue 3.5（`<script setup lang="ts">`）+ UnoCSS + `@songlist/viewer-ui`，纯静态站部署在 Cloudflare，无运行时后端依赖。
- **管理后台**（`apps/admin/`）：Vite 8 + Vue 3.5 + Antdv-Next（`^1.8.3`）+ `@antdv-next/icons` + UnoCSS（`presetAntd({ allowUnprefixed: false })` + `presetUno()`）+ `dayjs` + `@github/relative-time-element` + `@songlist/viewer-ui`。
- **后端 API**（`apps/api/`）：Bun + Elysia + Drizzle ORM（`bun:sqlite`）+ Zod + ExcelJS。
- **共享纯逻辑包**（`packages/shared/`）：零框架依赖，供 `apps/api` 与 `apps/admin` / `packages/viewer-ui` 共用。

## 模板与命名约定（Antdv-Next）

1. **组件名一律 `PascalCase`**：如 `<AButton>`、`<ATable>`、`<AFormItem>`、`<AModal>`、`<ACheckableTag>`、`<ATooltip>`，不再使用 `<a-button>` 等 kebab-case 写法。
2. **组件属性与事件一律 `camelCase`**（除 `v-model:*` 指令外）：如 `allowClear`、`dataSource`、`rowKey`、`okText`、`cancelText`、`confirmLoading`、`inputMode`、`maxlength`/`showCount`、`@pressEnter`、`@menuClick`、`@openChange`。
3. **避免严格模板类型报错**：
   - `ASwitch` 的 `checked` 在严格类型下可能产生 `CheckedValueType`（`string | number | boolean`），绑定布尔状态时使用 `:checked="flag" @change="v => (flag = Boolean(v))"` 或显式收敛类型。
   - `ASegmented` 绑定字面量联合类型（如 `'light' | 'dark'`）时，使用 `:value` + `@change` 类型守卫函数，避免把 `SegmentedValue` 直接赋给窄类型。
   - 表单与筛选控件优先使用 Antdv-Next 原生组件（`AButton`、`ATag`、`ARadioGroup`、`ASegmented` 等），不混用未统一样式的原生 `<button>`；可切换的标签筛选按钮统一采用 `<AButton size="small" :autoInsertSpace="false" :color="active ? 'primary' : 'default'" :variant="active ? 'solid' : 'outlined'">`（替代未选中态无边框/无底色、缺乏点击引导的 `ACheckableTag`）。
4. **图标来源**：管理后台图标一律来自 `@antdv-next/icons`；共享观众端组件使用轻量内联 SVG，避免强耦合特定图标包。

## 设计语言约束（管理后台）

- 遵循 Antdv-Next 设计体系，完整保留 `defaultAlgorithm` / `darkAlgorithm` 的语义色（成功 / 警告 / 错误）与三层中性表面，仅通过 `ConfigProvider` 注入用户可选的后台主题主色（`colorPrimary` / `colorInfo`）。
- 避免 AI 模板味：克制圆角（4 / 6 / 8px）、1px 清晰边框、禁止蓝紫霓虹渐变、禁止卡片 hover 悬浮上移效果。
- 根字号 `html` 保持标准 `16px`（保障 UnoCSS `rem` 栅格准确），正文默认字号 `14px` 仅设在 `body`；等宽字体栈在 `monospace` 前补齐中文字体回退（`'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei'`）。

## 代码格式化、校验与提交

- 代码格式化与检查使用 Oxc：`bun run fmt` / `bun run fmt:check` / `bun run lint`（配置见根目录 `.oxfmtrc.json`、`.oxlintrc.json`）。
- 类型与构建校验：`bun run typecheck`、`bun run build:admin`、`bun run build`、`bun test`。
- 代码注释（解释「为什么」）与 Git 提交信息一律使用中文。
