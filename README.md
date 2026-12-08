# songlist-multi · 多主播歌单系统

唱歌主播的歌曲展示与管理系统：采用**读写隔离架构**——**观众端**为纯静态页面（部署在 Cloudflare，无运行时后端依赖），**管理后台**由独立前后端服务（`apps/api` + `apps/admin`，SQLite 存储）提供歌单维护、多来源导入、背景图裁剪转码、快照备份与一键静态发布。

根路径 `/` 为系统介绍页（含「入驻主播」列表），各主播歌单在 `/<主播id>`。

## 仓库结构（Bun Workspaces）

- `src/`：观众端静态站（Vite 8 + Vue 3.5 + UnoCSS + `@songlist/viewer-ui`，默认端口 `5174`）
- `packages/shared/`：零框架依赖共享契约、标签拆分与主题色算法
- `packages/viewer-ui/`：观众端与管理后台共用的歌单壳层与卡片组件
- `apps/api/`：Bun + Elysia + Drizzle ORM（SQLite）+ Zod + ExcelJS 后端 API（默认端口 `3000`）
- `apps/admin/`：Vue 3.5 + Antdv-Next + UnoCSS 管理后台 SPA（默认端口 `5173`）

## 本地开发

```bash
bun install            # 安装工作区依赖
bun run db:migrate     # 初始化 / 升级 SQLite 数据库（data/app.db）
bun run cli:create-admin  # 引导创建首个管理员账号
bun run dev:api        # 启动后端 API（127.0.0.1:3000）
bun run dev:admin      # 启动管理后台（http://localhost:5173）
bun run dev            # 启动观众端静态站（http://localhost:5174）
bun run publish:local  # 生成静态发布产物到 data-publish/
```

本地预览观众端时，Vite 中间件优先读取 `data-publish/`（含 `/streamers.json`、`/streamers/*`、`/bg/*`），不存在时回退读取历史 `data-local/`。

## 数据迁移与发布

- 从旧 `data-local/streamers` 迁入 SQLite：`bun run migrate:prepare` 核对主播与 UID → 管理员在后台开通主播账号 → `bun run migrate:apply` 导入配置、别名、顺序、歌曲与双端 WebP 背景图。
- 发布流程：在管理后台点击「发布」（或执行 `bun run publish:local`）即可生成纯静态 JSON 与 WebP 产物，每次发布前自动留存最近 2 份歌曲快照。
- 历史 CLI（`scripts/publish.mjs`、`scripts/studio.mjs` 等）在过渡期保留作为只读回退工具。

## 常用校验与构建

```bash
bun run lint           # Oxlint 静态检查
bun run typecheck      # 全工作区类型检查
bun test               # 后端单测、安全测试、迁移与 Golden Parity 测试
bun run build          # 构建观众端静态站到 dist/
bun run build:admin    # 构建管理后台到 apps/admin/dist/
```

## 文档

- [项目约定与工作区结构](AGENTS.md)
- [后台改造架构设计](BACKEND-REDESIGN.md) · [详细实施规格](BACKEND-IMPLEMENTATION.md)
- [发布产物数据契约](docs/data-contract.md)
- [部署与数据源发布](docs/deploy.md)
- [开发指南（主题 / 歌曲规范 / 图片歌单）](docs/guide.md)
