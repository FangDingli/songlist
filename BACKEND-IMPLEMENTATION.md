# 后台实现规格（v1）

> 配套文档：[BACKEND-REDESIGN.md](BACKEND-REDESIGN.md)。产品决策、边界与已定方案以主文档为准；本文负责把决策落成可执行的表结构、接口、算法、页面、部署和任务。
>
> 状态：未开工。2026-11-25。
> 目标：下次开发（人或 AI）只读主文档 + 本文，就能直接建项目、写代码、跑测试。

---

## 0. 如何使用本文

### 0.1 阅读顺序

1. 主文档第 0 / 3 / 4 / 5 / 6 / 11 节：先确认决策。
2. 本文第 1 / 2 节：知道系统怎么分层、代码放哪。
3. 本文第 3 节：建库。
4. 本文第 5 / 6 / 7 节：写接口和核心流程。
5. 本文第 8 节：写后台页面。
6. 本文第 10 / 11 节：测试与任务拆解。

### 0.2 决策优先级

1. 主文档「0.2 已定决策」和「默认决策」。
2. 本文。
3. 代码注释。

如果实现时发现本文和主文档冲突，**停下来先改文档**，不要按代码猜。

### 0.3 通用完成定义（DoD）

一个任务算完成，必须同时满足：

- 代码通过 `bun run typecheck`。
- 新增/修改的逻辑有对应 `bun test`。
- 没有新增未使用的依赖。
- 错误走统一错误码，不把堆栈返回给前端。
- 涉及权限的接口有 IDOR 测试：普通账号访问他人主播返回 403/404。
- 涉及发布的改动，`bun run test:parity` 通过。
- 中文注释、中文提交信息。
- 本文或主文档同步更新（行为变了就改文档）。

---

## 1. 整体架构

### 1.1 组件图

```text
┌────────────────────────────── 管理侧 ──────────────────────────────┐
│                                                                    │
│  浏览器                                                            │
│   ├─ apps/admin（Vue 3 + Antdv-Next + vue-router）                 │
│   │     │ HTTPS /api（同源或 admin 子域）                           │
│   │     ▼                                                          │
│   ├─ apps/api（Bun + Elysia）                                      │
│   │     ├─ 鉴权 / 权限 / 限流 / CSRF                                │
│   │     ├─ 主播 / 歌曲 / 导入 / 备份 / 发布 / 图片                  │
│   │     ├─ SQLite（bun:sqlite + Drizzle）                          │
│   │     ├─ 文件：原图、优化图缓存                                   │
│   │     └─ 发布器：生成 data-publish/ 或上传到 CF / Nginx           │
│   │                                                                │
│   └─ 静态资源：admin 的 dist（Nginx / CF Pages 均可）              │
│                                                                    │
└────────────────────────────────────────────────────────────────────┘

┌────────────────────────────── 观众侧 ──────────────────────────────┐
│  静态托管（CF 或 Nginx）                                            │
│   ├─ 观众站 apps/web（现有代码，基本不动）                          │
│   └─ 发布产物：streamers.json / streamers/<id>/*.json / bg/*        │
│  观众只 fetch 静态 JSON，不请求 API、不带 Cookie                    │
└────────────────────────────────────────────────────────────────────┘
```

关键隔离：

- 观众侧不依赖 API、数据库、Cookie。
- 后台 API 挂了，已发布的静态歌单仍可访问。
- 发布器是唯一把数据库数据写到观众侧文件的组件。

### 1.2 本地开发拓扑

```text
localhost:5173  apps/admin（Vite）──proxy /api──▶ localhost:3000 apps/api
localhost:5174  apps/web（现有观众站，可选）
                                              │
                                              ├─ data/app.db
                                              ├─ data/uploads/
                                              └─ data-publish/
```

- 后台和 API 都在本机跑，不需要服务器。
- 观众站开发时可以让 Vite 中间件指向 `data-publish/`（包括 `/streamers.json`、`/streamers/*` 以及 `/bg/*`），或先复制到 `data-local` 同构目录。
- SQLite 文件可以直接用 `sqlite3`/DB Browser 查看。

### 1.3 生产拓扑（两种，后置决定）

**B（默认，观众站继续在 Cloudflare）**

```text
admin.example.com ──▶ 香港 1C1G
                       ├─ Nginx：admin dist
                       └─ /api → 127.0.0.1:3000（Elysia + SQLite + uploads）
                       └─ 发布器 → CF 数据 Worker（data.vupsong.com）
观众站 www.example.com ──▶ CF Worker（现有）
```

**A（观众站搬香港）**

```text
admin.example.com / www.example.com ──▶ 香港 1C1G
                                         ├─ Nginx：admin dist + 观众站 release
                                         ├─ /api → 127.0.0.1:3000
                                         └─ 发布器 → releases/<ts>/ + 软链
```

开发阶段只实现「写本地目录」的 target；A/B 的部署适配放到阶段 4。

### 1.4 请求生命周期

API 处理顺序固定为：

1. Nginx/TLS（生产）→ Bun HTTP。
2. `request-id`：生成 `X-Request-Id`，日志带上。
3. 请求体大小限制（JSON 1MB；multipart 按上传限制）。
4. 路由匹配；公开路由（login/health）跳过会话。
5. 读取 `songlist_session` Cookie → 查 `sessions` → 校验未过期/未吊销 → 加载 `accounts`。
6. 账号 `status='disabled'` → 401/403。
7. `must_change_password=1`：除 `/api/auth/me`、`/api/auth/password`、`/api/auth/logout` 外全部 403 `PASSWORD_CHANGE_REQUIRED`。
8. 写请求（POST/PATCH/PUT/DELETE）校验 `Origin`/`Sec-Fetch-Site` + `X-CSRF-Token`。
9. 角色/资源检查：`requireStreamer(id)` 或 `requireAdmin()`。
10. Zod 校验 body/query/params。
11. service 层执行业务（事务、锁、审计）。
12. 统一响应/错误。

**路由里不做 SQL，不直接读写文件。** 路由只做参数解析、权限、调用 service。

### 1.5 模块边界

```text
apps/api/src/
  routes/plugins  → 只关心 HTTP、鉴权、校验
  services        → 业务规则、事务、锁、审计
  repositories    → 可选；v1 允许 service 直接用 Drizzle，但所有查询集中
  db              → schema / client / migrations
  publish         → 投影、manifest、target
  importers       → 三个 adapter
  images          → Bun.Image 管线
```

依赖方向：

```text
routes → services → db / publish / importers / images
admin  → HTTP API（不 import 服务端代码）
web    → 只 import packages/shared 的纯函数
shared → 无 Node/DOM 依赖
```

### 1.6 关键原则

1. **单进程、单写者**：一个 Bun API 进程 + 一个 SQLite 文件。不要起多实例写同一个 DB。
2. **同步 DB，异步 IO**：`bun:sqlite` 是同步的；事务回调里不能 `await`。图片/网络放在事务外。
3. **锁**：同一主播的写操作（歌曲、配置、导入、发布、恢复、背景图）用 `withStreamerLock(id)` 串行；发布全部再套全局锁。
4. **投影**：数据库行不直接变成观众 JSON；发布器只输出 `PublishedConfig` / `PublishedSong`。
5. **发布是提交点**：导入/编辑只改 DB；发布才改静态文件。
6. **审计只记 6 类**：见主文档 6.5；普通写不记。
7. **不信任输入**：upload/xlsx/抓取都按不可信数据处理（大小、行数、magic bytes、域名白名单）。
8. **幂等/可重试**：发布/恢复/导入应用失败可重跑；重复发布不应破坏上一版。

### 1.7 核心数据流

| 场景 | 流程 |
|---|---|
| 登录 | UID+密码 → 校验 → 建 session → Set-Cookie + CSRF cookie |
| 改歌 | 权限 → 锁 → 事务更新 songs + `data_rev+1` + `songs_updated_at` |
| 导入 | 解析 → staging → 预览决策 → 单事务应用 → `data_rev+1` |
| 发布 | 锁 → 非空校验 → 歌曲备份 → 生成文件 → 原子写 → 更新 `published_rev` |
| 恢复 | 锁 → 读备份 → 事务替换 songs → `data_rev+1` → 不发布 |
| 换背景 | 上传 → Bun.Image 两版 → 归档旧图 → DB active → `data_rev+1` |
| 管理员改他人 | 角色短路 → 同一套 service → 只记 6 类事件 |

### 1.8 错误处理

统一 `AppError`：

```ts
class AppError extends Error {
  constructor(
    public code: ErrorCode,
    public status: number,
    message: string,
    public details?: unknown,
  ) {
    super(message)
  }
}
```

- service 抛 `AppError`；路由不写 `try/catch`（交给全局错误插件）。
- 未知错误：记录完整堆栈到服务端日志，返回 500 `INTERNAL`，不带堆栈。
- 校验错误：400 `VALIDATION_ERROR`，`details` 带字段。
- 未登录：401 `UNAUTHORIZED`；无权限：403 `FORBIDDEN`；资源不存在：404；冲突：409。
- 错误码表见第 5.12 节。

### 1.9 日志与可观测性

- 每条请求：`requestId / method / path / status / durationMs / accountId? / streamerId?`。
- 不记录密码、Cookie、CSRF token、完整 xlsx、完整图片。
- 业务事件写 `audit_logs`；运维日志写 stdout，由 systemd/journald 收集。
- `/api/health` 返回 `{ ok, version, db, uptime }`；DB 检查执行 `SELECT 1`。

---

## 2. 仓库与工程结构

### 2.1 目录树

```text
songlist-multi/
  package.json
  bunfig.toml
  tsconfig.base.json
  .env.example
  .gitignore

  apps/
    api/
      package.json
      drizzle.config.ts
      src/
        index.ts                 # Bun.serve / Elysia listen
        app.ts                   # 组装插件与路由
        env.ts                   # 环境变量解析 + 校验
        db/
          client.ts              # Database + PRAGMA
          schema.ts              # Drizzle schema
          migrate.ts             # 迁移执行
          seed.ts                # 初始管理员
        plugins/
          auth.ts                # session/account 注入
          csrf.ts
          error.ts
          rate-limit.ts
          request-id.ts
        modules/
          auth/{routes,service,schemas}.ts
          streamers/{routes,service,schemas}.ts
          songs/{routes,service,schemas}.ts
          imports/{routes,service,apply,schemas}.ts
          backups/{routes,service}.ts
          publish/{routes,service,projection,manifest}.ts
          images/{routes,service}.ts
          admin/{routes,service,schemas}.ts
          audit/service.ts
        lib/
          errors.ts
          ids.ts
          time.ts
          lock.ts
          hash.ts
          paths.ts
          password.ts
          cookies.ts
          result.ts
        publish/
          targets/{index.ts,local.ts,cf.ts,nginx.ts}
        importers/
          types.ts
          normalize.ts
          excel.ts
          starlwr.ts
          twosome.ts
        cli/
          publish-local.ts
          create-admin.ts
          backup.ts
      test/
        helpers.ts
        auth.test.ts
        streamers.test.ts
        songs.test.ts
        imports.test.ts
        publish.test.ts
        backups.test.ts
        security.test.ts
        fixtures/

    admin/
      package.json
      index.html
      vite.config.ts
      src/
        main.ts
        App.vue
        router.ts
        api/client.ts
        stores/auth.ts
        composables/{useAsync,usePagination,useDirty}.ts
        layouts/AdminLayout.vue
        pages/
          LoginPage.vue
          ChangePasswordPage.vue
          DashboardPage.vue
          SongsPage.vue
          SettingsPage.vue
          ImportPage.vue
          BackupsPage.vue
          admin/AccountsPage.vue
          admin/AuditPage.vue
        components/
          DirtyBadge.vue
          PublishButton.vue
          SongEditorModal.vue
          ImportPreviewTable.vue
          BackgroundUploader.vue
          AdminBanner.vue
          EmptyState.vue

    web/                       # 现有观众站，阶段 1 后再迁入

  packages/
    shared/
      package.json
      src/
        index.ts
        types.ts               # PublishedConfig / PublishedSong / API 通用类型
        normalize.ts           # normalizeTitle / normalizeId
        ids.ts                 # id 校验
        songs.ts               # songTags / songLangs（纯函数）
        theme.ts               # deriveSeed（纯函数）
        constants.ts           # 默认主题、限制

  scripts/                     # 现有转换脚本；逐步变成 adapter 或迁移工具
  data/                        # gitignored：app.db、uploads
  .bun-cache/                  # gitignored：Bun 下载缓存，留在项目内
  data-publish/                # gitignored：发布输出
  docs/
  BACKEND-REDESIGN.md
  BACKEND-IMPLEMENTATION.md
```

包名约定：

- `@songlist/shared`、`@songlist/api`、`@songlist/admin`。
- 相互依赖用 `workspace:*`；`apps/web` 暂保留现有包名。
- 根 `package.json` 加 `"workspaces": ["apps/*", "packages/*"]`。
- `packages/shared` 直接导出 TS 源码（`"exports": { ".": "./src/index.ts" }`）；`tsconfig.base.json` 配 `paths: { "@songlist/shared": ["packages/shared/src/index.ts"] }`，API 和 admin 都从这里取类型/纯函数。
- `bunfig.toml`：

  ```toml
  [install]
  linker = "hoisted"          # 扁平真实 node_modules；不用 isolated 的 node_modules/.bun 中心 store

  [install.cache]
  dir = "./.bun-cache"        # 下载缓存留在项目内，不用 ~/.bun/install/cache 全局 store
  ```

  `.bun-cache/` 加进 `.gitignore`。本机 Bun 1.3.14 已实测：`[install.cache] dir` 会把 `bun pm cache` 指到项目目录；相对路径按执行 cwd 解析，所以 `bun install` 一律从仓库根目录跑。最低版本要求 `bun >= 1.3.14`（`Bun.Image` / `Bun.cron()` 已验证可用），生产建议 1.4.x。

过渡期约束（阶段 1 之前）：

- 不改根 `package.json` 的 `dependencies`；只加 `workspaces` 和 scripts。
- 现有观众站继续用 `npm run dev` / `npm run build`，不要切到 `bun run build:web`。
- `package-lock.json` 和 `bun.lock` 暂时并存；等 `apps/web` 迁入后再删旧锁。
- 根 `npm run build` 必须仍然通过，避免 CF 的 Git 构建断掉。

### 2.2 根 `package.json` scripts

```json
{
  "scripts": {
    "dev": "vite --host",
    "build": "vue-tsc --noEmit && vite build",
    "preview": "vite preview",
    "deploy": "vue-tsc --noEmit && vite build && wrangler deploy",
    "studio": "node scripts/studio.mjs",
    "dev:api": "bun --filter @songlist/api dev",
    "dev:admin": "bun --filter @songlist/admin dev",
    "db:generate": "bun --filter @songlist/api db:generate",
    "db:migrate": "bun --filter @songlist/api db:migrate",
    "db:seed": "bun --filter @songlist/api db:seed",
    "cli:create-admin": "bun --filter @songlist/api create-admin",
    "test": "bun test",
    "test:parity": "bun --filter @songlist/api test:parity",
    "typecheck": "bun --filter @songlist/api typecheck && bun --filter @songlist/admin typecheck",
    "build:admin": "bun --filter @songlist/admin build",
    "publish:local": "bun --filter @songlist/api publish:local",
    "backup": "bun --filter @songlist/api backup"
  }
}
```

`apps/api/package.json` scripts：

```json
{
  "scripts": {
    "dev": "bun --watch src/index.ts",
    "start": "bun src/index.ts",
    "db:generate": "drizzle-kit generate",
    "db:migrate": "bun src/db/migrate.ts",
    "db:seed": "bun src/db/seed.ts",
    "create-admin": "bun src/cli/create-admin.ts",
    "publish:local": "bun src/cli/publish-local.ts",
    "backup": "bun src/cli/backup.ts",
    "test": "bun test",
    "test:parity": "bun test test/parity.test.ts",
    "typecheck": "tsc --noEmit"
  }
}
```

`apps/admin/package.json` scripts：

```json
{
  "scripts": {
    "dev": "vite",
    "build": "vue-tsc --noEmit && vite build",
    "typecheck": "vue-tsc --noEmit",
    "preview": "vite preview"
  }
}
```

> 过渡期（`apps/web` 迁入前）务必保留原有根 `dev`、`build`、`preview`、`deploy`、`studio` 脚本不变，避免破坏现有观众站开发命令与 CF Git 构建；仅追加后端/后台脚本。等 `apps/web` 迁入后再把 `dev` / `build:web` 切换为 `--filter @songlist/web`。

### 2.3 环境变量

`.env.example`（本地复制为 `.env`，不提交）：

```dotenv
NODE_ENV=development
HOST=127.0.0.1
PORT=3000

# 路径
DATABASE_PATH=./data/app.db
UPLOAD_DIR=./data/uploads
PUBLISH_DIR=./data-publish
TMP_DIR=./data/tmp
BACKUP_DIR=./data/backups

# 发布/访问
PUBLIC_BASE_URL=
APP_ORIGIN=http://localhost:5173
COOKIE_SECURE=false
TRUST_PROXY=false

# 限制
MAX_IMAGE_MB=5
MAX_EXCEL_MB=5
MAX_EXCEL_ROWS=10000
MAX_STREAMER_UPLOAD_MB=100
SESSION_TTL_DAYS=7

# 阶段 4 的 CF target（v1 不需要）
CF_ACCOUNT_ID=
CF_API_TOKEN=
CF_DATA_WORKER=vupsong-config-data

LOG_LEVEL=info
```

规则：

- **workspace 根目录解析（重要）**：通过 `bun --filter @songlist/api ...` 运行时，进程 `cwd` 为 `apps/api/` 而非仓库根。`apps/api/src/env.ts` 必须通过 `import.meta.dir` 向上定位仓库根目录 `ROOT_DIR`，显式从 `ROOT_DIR/.env` 加载环境变量，并将 `DATABASE_PATH`、`UPLOAD_DIR`、`PUBLISH_DIR`、`TMP_DIR`、`BACKUP_DIR` 等相对路径统一按 `ROOT_DIR` 解析（绝对路径保持原样）。
- `PUBLIC_BASE_URL` 为空：背景图输出相对路径 `/bg/...`；设置后输出绝对 URL。
- `APP_ORIGIN` 用于 CSRF/Origin 校验；生产填 `https://admin.example.com`。
- 密钥只放 `.env` / systemd `EnvironmentFile`，权限 600，不提交。
- 生产 `COOKIE_SECURE=true`、`TRUST_PROXY=true`。

### 2.4 本地启动顺序

```bash
bun install
cp .env.example .env
bun run db:migrate
bun run cli:create-admin        # 仅引导首个管理员；主播账号一律走后台「账号管理 → 新建主播」
bun run dev:api                 # http://127.0.0.1:3000
bun run dev:admin               # http://localhost:5173，代理 /api
```

观众站：

```bash
bun run dev                     # 现有 Vite；阶段 1 之后再把中间件指向 data-publish
```

### 2.5 数据库迁移流程

- `apps/api/drizzle.config.ts` 指向 `src/db/schema.ts` 和 `drizzle/`。
- 开发：`bun run db:generate` 生成 SQL；人工检查后提交。
- 部署：备份 DB → `bun run db:migrate` → 重启 API。
- 迁移是 forward-only；不写 down migration。回滚靠备份。
- 生产迁移前必须 `VACUUM INTO` 一份。

### 2.6 管理员引导

- 第一个管理员用 CLI 创建：

```bash
bun --filter @songlist/api create-admin --uid <B站UID> --password <强密码>
```

- CLI 只允许在没有管理员时创建；或显式 `--force` 并提示。**它只用于引导首个管理员 / 灾后恢复，不用于建主播账号。**
- **日常建主播账号的唯一流程**：主播通过其他联系方式联系管理员 → 管理员核对身份与 B 站 UID → 在 `/admin/accounts` 的「新建主播」输入主播 id、标题、UID（初始密码可留空）→ 同一事务创建账号 + 空歌单主播（歌曲为空）→ 管理员把初始密码告知主播 → 主播首登改密并自己填内容。
- 之后管理员账号在后台 `/admin/accounts` 管理。
- 不给管理员自助注册入口；迁移脚本也不自动创建真实主播账号（见 10.4 / 11.3）。

### 2.7 代码风格

- TypeScript strict；禁止 `any`（确需时用 `unknown` + 收窄）。
- 路由文件只做 HTTP；业务在 service；SQL 在 service/repository。
- 时间统一 ISO 8601 UTC；日期字段 `YYYY-MM-DD`（Asia/Shanghai）。
- 名称：DB snake_case；TS camelCase；API JSON camelCase。
- 中文注释解释「为什么」，不解释「做了什么」。
- 提交信息中文，一次提交一个主题。

---

## 3. 数据库设计

### 3.1 总览

| 表 | 用途 |
|---|---|
| `accounts` | 登录账号（UID、密码、角色、状态） |
| `streamers` | 主播页面配置、发布版本标记 |
| `songs` | 歌曲行，软删 |
| `song_backups` | 发布前歌曲快照，每个主播 2 条 |
| `sessions` | 登录会话 |
| `audit_logs` | 6 类关键事件 |
| `streamer_aliases` | 中文别名，全局唯一 |
| `import_sources` | starlwr / 2some 来源配置 |
| `import_batches` | 导入批次（预览/应用状态，不做回滚） |
| `import_staging` | 预览期行数据 |
| `background_images` | 背景图原图/优化图记录 |

不建：`song_catalog`、`releases`、`config_versions`、`publish_jobs`。

### 3.2 完整 DDL

> 以下 DDL 是 canonical。Drizzle schema 必须与它一致；CHECK 如果 Drizzle 版本不支持，就写进手写 migration。

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
PRAGMA synchronous = NORMAL;

-- ------------------------------------------------------------
-- accounts
-- ------------------------------------------------------------
CREATE TABLE accounts (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  uid                   TEXT NOT NULL UNIQUE,
  role                  TEXT NOT NULL DEFAULT 'user'
                          CHECK (role IN ('user', 'admin')),
  password_hash         TEXT NOT NULL,
  must_change_password  INTEGER NOT NULL DEFAULT 1
                          CHECK (must_change_password IN (0, 1)),
  status                TEXT NOT NULL DEFAULT 'active'
                          CHECK (status IN ('active', 'disabled')),
  last_login_at         TEXT,
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL,
  CHECK (length(uid) BETWEEN 1 AND 20)
);
CREATE INDEX idx_accounts_role ON accounts(role);

-- ------------------------------------------------------------
-- streamers
-- ------------------------------------------------------------
CREATE TABLE streamers (
  id                    TEXT PRIMARY KEY
                          CHECK (length(id) BETWEEN 1 AND 32)
                          CHECK (id = lower(id)),
  account_id            INTEGER NOT NULL UNIQUE
                          REFERENCES accounts(id) ON DELETE RESTRICT,
  display_order         INTEGER,
  title                 TEXT NOT NULL DEFAULT '',
  subtitle              TEXT,
  avatar                TEXT,
  avatar_manual         INTEGER NOT NULL DEFAULT 0
                          CHECK (avatar_manual IN (0, 1)),
  mobile_cols           INTEGER NOT NULL DEFAULT 1
                          CHECK (mobile_cols IN (1, 2)),
  order_template        TEXT,
  liveroom_id           TEXT,
  favicon               TEXT,
  theme                 TEXT,
  theme_forced          INTEGER NOT NULL DEFAULT 0
                          CHECK (theme_forced IN (0, 1)),
  songs_updated_at      TEXT,
  data_rev              INTEGER NOT NULL DEFAULT 0,
  published_rev         INTEGER NOT NULL DEFAULT 0,
  published_config_json TEXT,
  last_published_at     TEXT,
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL,
  CHECK (published_rev <= data_rev)
);
CREATE INDEX idx_streamers_order ON streamers(display_order, id);

-- ------------------------------------------------------------
-- songs
-- ------------------------------------------------------------
CREATE TABLE songs (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  streamer_id       TEXT NOT NULL
                      REFERENCES streamers(id) ON DELETE RESTRICT,
  position          INTEGER NOT NULL DEFAULT 0,
  title             TEXT NOT NULL CHECK (length(trim(title)) > 0),
  normalized_title  TEXT NOT NULL,
  singer            TEXT NOT NULL DEFAULT '',
  lang              TEXT NOT NULL DEFAULT '',
  genre             TEXT NOT NULL DEFAULT '',
  sc                TEXT,
  paid              TEXT,
  remark            TEXT,
  video             TEXT,
  source            TEXT NOT NULL DEFAULT 'manual'
                      CHECK (source IN ('manual', 'excel', 'starlwr', '2some')),
  field_provenance  TEXT NOT NULL DEFAULT '{}',
  deleted_at        TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);
CREATE INDEX idx_songs_streamer_pos
  ON songs(streamer_id, position, id) WHERE deleted_at IS NULL;
CREATE INDEX idx_songs_streamer_title
  ON songs(streamer_id, normalized_title) WHERE deleted_at IS NULL;
CREATE INDEX idx_songs_streamer_deleted
  ON songs(streamer_id, deleted_at);

-- ------------------------------------------------------------
-- song_backups
-- ------------------------------------------------------------
CREATE TABLE song_backups (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  streamer_id    TEXT NOT NULL
                   REFERENCES streamers(id) ON DELETE CASCADE,
  created_at     TEXT NOT NULL,
  songs_json     TEXT NOT NULL,
  hash           TEXT NOT NULL,
  song_count     INTEGER NOT NULL CHECK (song_count >= 0),
  format_version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (streamer_id, hash)
);
CREATE INDEX idx_song_backups_streamer
  ON song_backups(streamer_id, created_at DESC, id DESC);

-- ------------------------------------------------------------
-- sessions
-- ------------------------------------------------------------
CREATE TABLE sessions (
  token_hash    TEXT PRIMARY KEY,
  account_id    INTEGER NOT NULL
                  REFERENCES accounts(id) ON DELETE CASCADE,
  csrf_token    TEXT NOT NULL,
  expires_at    TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  last_seen_at  TEXT,
  ip            TEXT,
  user_agent    TEXT,
  revoked_at    TEXT
);
CREATE INDEX idx_sessions_account ON sessions(account_id);
CREATE INDEX idx_sessions_expires ON sessions(expires_at);

-- ------------------------------------------------------------
-- audit_logs
-- ------------------------------------------------------------
CREATE TABLE audit_logs (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id     INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  actor_role   TEXT NOT NULL
                 CHECK (actor_role IN ('user', 'admin', 'system')),
  action       TEXT NOT NULL
                 CHECK (action IN (
                   'login_failed',
                   'password_changed',
                   'account_changed',
                   'import_replaced',
                   'published',
                   'restored'
                 )),
  target_type  TEXT,
  target_id    TEXT,
  detail       TEXT,
  ip           TEXT,
  created_at   TEXT NOT NULL
);
CREATE INDEX idx_audit_created ON audit_logs(created_at DESC);
CREATE INDEX idx_audit_action ON audit_logs(action, created_at DESC);

-- ------------------------------------------------------------
-- streamer_aliases
-- ------------------------------------------------------------
CREATE TABLE streamer_aliases (
  alias_norm     TEXT PRIMARY KEY,
  alias_display  TEXT NOT NULL,
  streamer_id    TEXT NOT NULL
                   REFERENCES streamers(id) ON DELETE CASCADE,
  created_at     TEXT NOT NULL
);
CREATE INDEX idx_aliases_streamer ON streamer_aliases(streamer_id);

-- ------------------------------------------------------------
-- import_sources
-- ------------------------------------------------------------
CREATE TABLE import_sources (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  streamer_id   TEXT NOT NULL
                  REFERENCES streamers(id) ON DELETE CASCADE,
  type          TEXT NOT NULL
                  CHECK (type IN ('starlwr', '2some')),
  label         TEXT NOT NULL,
  config        TEXT NOT NULL,
  last_sync_at  TEXT,
  last_status   TEXT CHECK (last_status IN ('ok', 'error')),
  last_error    TEXT,
  enabled       INTEGER NOT NULL DEFAULT 1
                  CHECK (enabled IN (0, 1)),
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  UNIQUE (streamer_id, type)
);

-- ------------------------------------------------------------
-- import_batches
-- ------------------------------------------------------------
CREATE TABLE import_batches (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  streamer_id  TEXT NOT NULL
                 REFERENCES streamers(id) ON DELETE CASCADE,
  source_type  TEXT NOT NULL
                 CHECK (source_type IN ('excel', 'starlwr', '2some')),
  source_id    INTEGER
                 REFERENCES import_sources(id) ON DELETE SET NULL,
  mode         TEXT NOT NULL
                 CHECK (mode IN ('append', 'replace')),
  operator_id  INTEGER
                 REFERENCES accounts(id) ON DELETE SET NULL,
  status       TEXT NOT NULL
                 CHECK (status IN ('parsed', 'previewed', 'applied', 'cancelled', 'expired')),
  stats        TEXT,
  config_patch TEXT,
  warnings     TEXT,
  created_at   TEXT NOT NULL,
  applied_at   TEXT,
  expires_at   TEXT
);
CREATE INDEX idx_import_batches_streamer
  ON import_batches(streamer_id, created_at DESC);
CREATE INDEX idx_import_batches_expires
  ON import_batches(expires_at);

-- ------------------------------------------------------------
-- import_staging
-- ------------------------------------------------------------
CREATE TABLE import_staging (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id          INTEGER NOT NULL
                      REFERENCES import_batches(id) ON DELETE CASCADE,
  row_no            INTEGER NOT NULL,
  raw               TEXT NOT NULL,
  normalized_title  TEXT NOT NULL,
  decision          TEXT NOT NULL DEFAULT 'pending'
                      CHECK (decision IN (
                        'pending', 'skip', 'add_anyway', 'reuse', 'force_new'
                      )),
  matched_song_id   INTEGER
                      REFERENCES songs(id) ON DELETE SET NULL,
  matched_song_ids  TEXT,
  overrides         TEXT,
  suggestions       TEXT,
  UNIQUE (batch_id, row_no)
);
CREATE INDEX idx_import_staging_batch ON import_staging(batch_id, row_no);

-- ------------------------------------------------------------
-- background_images
-- ------------------------------------------------------------
CREATE TABLE background_images (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  streamer_id   TEXT NOT NULL
                  REFERENCES streamers(id) ON DELETE CASCADE,
  original_path TEXT NOT NULL,
  mobile_path   TEXT NOT NULL,
  desktop_path  TEXT NOT NULL,
  hash          TEXT NOT NULL,
  mime          TEXT NOT NULL,
  width         INTEGER NOT NULL CHECK (width > 0),
  height        INTEGER NOT NULL CHECK (height > 0),
  bytes         INTEGER NOT NULL CHECK (bytes >= 0),
  optimized_bytes INTEGER,
  status        TEXT NOT NULL DEFAULT 'active'
                  CHECK (status IN ('active', 'archived')),
  created_at    TEXT NOT NULL,
  replaced_at   TEXT
);
CREATE UNIQUE INDEX uq_background_active
  ON background_images(streamer_id) WHERE status = 'active';
CREATE INDEX idx_background_streamer
  ON background_images(streamer_id, status, created_at DESC);
```

### 3.3 表关系与删除策略

| 关系 | 删除行为 | 说明 |
|---|---|---|
| accounts → streamers | RESTRICT | 账号只禁用，不硬删；有主播时不能删账号 |
| accounts → sessions | CASCADE | 账号删除时清会话（正常不会发生） |
| accounts → audit_logs | SET NULL | 保留审计，actor 置空 |
| streamers → songs | RESTRICT | 不硬删主播；v1 无删除主播接口 |
| streamers → song_backups | CASCADE | 仅清理用 |
| streamers → aliases / sources / batches / backgrounds | CASCADE | 主播硬删时清理（v1 不提供） |
| import_batches → staging | CASCADE | 批次清理 |
| import_sources → batches | SET NULL | 来源删了，历史批次保留 |
| songs → staging.matched_song_id | SET NULL | 歌删了，预览引用置空 |

### 3.4 索引与查询模式

**歌曲列表**

```sql
SELECT id, position, title, singer, lang, genre, sc, paid, remark, video,
       source, deleted_at, updated_at
FROM songs
WHERE streamer_id = ? AND deleted_at IS NULL
ORDER BY position, id
LIMIT ? OFFSET ?;
```

- `keyword`：`AND (title LIKE ? OR singer LIKE ?)`，`%kw%`；单主播千行不需要 FTS。
- `tag`：应用层按 `songTags/songLangs` 拆分过滤，再分页。v1 可接受；数据到万级再建 `song_tags`。
- `includeDeleted=true`：去掉 `deleted_at IS NULL`，用于后台「显示已删除」。

**主播清单（发布）**

```sql
SELECT id, published_config_json
FROM streamers
WHERE published_rev > 0
ORDER BY (display_order IS NULL), display_order, id;
```

**dirty**

```sql
SELECT id, data_rev, published_rev, (data_rev != published_rev) AS dirty
FROM streamers;
```

**别名反查**

```sql
SELECT streamer_id FROM streamer_aliases WHERE alias_norm = ?;
```

**发布前备份**

```sql
SELECT * FROM songs WHERE streamer_id = ? ORDER BY id;
```

**裁剪备份**

```sql
DELETE FROM song_backups
WHERE streamer_id = ?
  AND id NOT IN (
    SELECT id FROM song_backups
    WHERE streamer_id = ?
    ORDER BY created_at DESC, id DESC
    LIMIT 2
  );
```

### 3.5 事务与并发

- `bun:sqlite` 同步；Drizzle 的 `db.transaction((tx) => { ... })` 回调里**不能** `await`。
- 需要网络/图片/文件 IO 的动作放在事务外；先准备好数据，再开事务写。
- 写入统一走锁，按场景分为**排队锁（普通写）**与**非阻塞互斥锁（发布/导入，占用时直接返回 409）**：

```ts
// lib/lock.ts
const chains = new Map<string, Promise<void>>()
const activeBusy = new Set<string>()

/** 排队锁：用于普通歌曲/配置 CRUD，顺序执行避免写冲突 */
export function withLock<T>(key: string, fn: () => Promise<T> | T): Promise<T> {
  const prev = chains.get(key) ?? Promise.resolve()
  const run = prev.then(fn, fn) // 前一个失败也继续
  const tail = run.then(() => {}, () => {})
  chains.set(key, tail)
  tail.finally(() => {
    if (chains.get(key) === tail) chains.delete(key)
  })
  return run
}

/** 非阻塞互斥锁：用于发布、导入等长任务，已有进行中请求时立即抛 409 */
export async function tryWithLock<T>(
  key: string,
  code: 'PUBLISH_LOCKED' | 'IMPORT_LOCKED',
  message: string,
  fn: () => Promise<T> | T,
): Promise<T> {
  if (activeBusy.has(key)) throw new AppError(code, 409, message)
  activeBusy.add(key)
  try {
    return await withLock(key, fn)
  } finally {
    activeBusy.delete(key)
  }
}

export const withStreamerLock = <T>(id: string, fn: () => Promise<T> | T) =>
  withLock(`streamer:${id}`, fn)

export const tryStreamerLock = <T>(
  id: string,
  code: 'PUBLISH_LOCKED' | 'IMPORT_LOCKED',
  message: string,
  fn: () => Promise<T> | T,
) => tryWithLock(`streamer:${id}`, code, message, fn)

export const tryGlobalPublishLock = <T>(fn: () => Promise<T> | T) =>
  tryWithLock('publish:all', 'PUBLISH_LOCKED', '批量发布正在进行中', fn)
```

- 普通写接口（song/config/backup restore/background）套 `withStreamerLock`。
- 发布、导入（创建/应用）套 `tryStreamerLock`，占用时立即返回 `409 PUBLISH_LOCKED` / `409 IMPORT_LOCKED`；发布全部套 `tryGlobalPublishLock`，内部逐个 `tryStreamerLock`。
- 导入应用：先 staging（可分批），应用阶段单事务；行数上限 10,000，1.5k 行毫秒级。
- `SQLITE_BUSY`：`busy_timeout=5000`；仍失败返回 503 `DB_BUSY`，提示重试。

### 3.6 软删与恢复

- `songs.deleted_at` 为 ISO 时间；所有观众查询/发布投影过滤。
- 后台 `DELETE` 是软删；`POST /songs/:id/restore` 清空 `deleted_at`。
- 软删不改变 `position`；恢复后按原位置参与排序。
- 全量覆盖时「未出现的旧歌」软删；不物理删。
- 物理删除只在维护脚本/清理归档时做，不通过 API。

### 3.7 数据版本

- `data_rev`：每次影响发布产物的写操作 +1。包括：歌曲增删改/排序/恢复、配置、别名、背景图、首页顺序（全局批量）。
- `published_rev`：成功发布时写为发布开始时的 `data_rev`。
- `dirty = data_rev != published_rev`。
- 发布过程中加锁，避免写入；若仍有写入（例如外部脚本），`published_rev` 用开始快照，发布后仍 dirty。
- `songs_updated_at`：歌曲内容变化时设为今天（Asia/Shanghai）；配置变化不改。
- 恢复歌曲快照：`data_rev+1`、`songs_updated_at=今天`、`published_rev` 不变。

统一 helper：

```ts
function bumpDataRev(
  tx: Tx,
  streamerId: string,
  opts: { songsUpdatedAt?: string } = {},
) {
  tx.update(streamers).set({
    dataRev: sql`${streamers.dataRev} + 1`,
    updatedAt: nowIso(),
    ...(opts.songsUpdatedAt ? { songsUpdatedAt: opts.songsUpdatedAt } : {}),
  }).where(eq(streamers.id, streamerId)).run()
}
```

- 一个事务里无论改了几首歌，只调用一次。
- 只改配置时不要传 `songsUpdatedAt`。
- 首页顺序调整：对全部主播各调用一次（或 `UPDATE streamers SET data_rev = data_rev + 1`）。

### 3.8 发布配置快照

`streamers.published_config_json` 存上次成功发布生成的 `config.json` 原文（JSON 字符串）：

- 只用于生成 `streamers.json`，保证其他主播未发布的配置不会泄漏。
- 不是配置备份，不提供恢复入口。
- 发布成功后写入；发布失败不写。
- 新主播 `published_rev=0`，不进入清单；首次发布后写入。

### 3.9 备份表

`song_backups.songs_json` 是 `songs` 表行数组（含内部字段），示例：

```json
[
  {
    "id": 42,
    "streamer_id": "shio",
    "position": 10,
    "title": "晴天",
    "normalized_title": "晴天",
    "singer": "周杰伦",
    "lang": "国语",
    "genre": "流行",
    "sc": null,
    "paid": null,
    "remark": null,
    "video": null,
    "source": "manual",
    "field_provenance": "{\"title\":\"manual\"}",
    "deleted_at": null,
    "created_at": "2026-11-01T00:00:00.000Z",
    "updated_at": "2026-11-20T00:00:00.000Z"
  }
]
```

- `hash`：对 `songs_json` 做规范化（按 id 排序、字段固定顺序）后的 SHA-256。
- `song_count`：数组长度。
- `format_version=1`：以后结构变化时判断兼容。
- 唯一键 `(streamer_id, hash)`：相同快照不重复存。
- 只保留 2 条（按 `created_at DESC, id DESC`）。

### 3.10 导入表

`import_staging.raw` 示例：

```json
{
  "title": "晴天",
  "singer": "周杰伦",
  "lang": "国语",
  "genre": "流行",
  "sc": null,
  "paid": null,
  "remark": null,
  "video": null,
  "rowNo": 12
}
```

`matched_song_ids` 示例：`[42, 108]`。
`overrides` 示例：`["singer", "lang"]`（用户在预览里勾选强制覆盖的字段）。
`suggestions`：v1 可以为 `null`；留字段给以后。

### 3.11 审计表

`detail` 按 action 约定：

| action | detail 示例 |
|---|---|
| `login_failed` | `{ "uid": "123", "reason": "bad_password" }` |
| `password_changed` | `{ "targetAccountId": 2, "by": "self" }` |
| `account_changed` | `{ "targetAccountId": 2, "change": "disable" }` |
| `import_replaced` | `{ "batchId": 7, "added": 10, "deleted": 2, "updated": 5 }` |
| `published` | `{ "publishedRev": 12, "songCount": 1104, "durationMs": 320 }` |
| `restored` | `{ "backupId": 3, "songCount": 1104 }` |

### 3.12 迁移策略

- Drizzle schema 是 source of truth；`drizzle-kit generate` 输出 SQL。
- 所有迁移 SQL 进仓库 `apps/api/drizzle/`。
- 启动时不自动迁移；部署脚本显式跑。
- 迁移前备份；迁移失败回滚备份（v1 手动）。
- 新增字段优先 nullable 或有 default，避免旧数据阻塞。

### 3.13 数据字典

**枚举**

- `accounts.role`: `user` | `admin`
- `accounts.status`: `active` | `disabled`
- `songs.source`: `manual` | `excel` | `starlwr` | `2some`
- `import_batches.status`: `parsed` | `previewed` | `applied` | `cancelled` | `expired`
- `import_staging.decision`: `pending` | `skip` | `add_anyway` | `reuse` | `force_new`
- `import_sources.type`: `starlwr` | `2some`
- `background_images.status`: `active` | `archived`
- `audit_logs.action`: 6 个固定值

**JSON 字段**

- `songs.field_provenance`: `{ [field]: 'manual' | 'import:excel' | 'import:starlwr' | 'import:2some' }`
- `streamers.published_config_json`: `PublishedConfig`
- `song_backups.songs_json`: `SongRow[]`
- `import_staging.raw`: `RawSong`
- `import_staging.matched_song_ids`: `number[]`
- `import_staging.overrides`: `string[]`
- `audit_logs.detail`: `Record<string, unknown>`

## 4. 发布产物与投影

### 4.1 输出目录

```text
<publish-root>/
  streamers.json                       # [{ id, config }]
  streamers/<id>/config.json
  streamers/<id>/songs.json
  bg/<id>/<hash>-mobile.webp
  bg/<id>/<hash>-desktop.webp
```

- 本地 `LocalDirTarget` 写到 `PUBLISH_DIR`（默认 `./data-publish`）。
- 写文件用「临时目录 → rename」；`streamers.json` 最后替换，避免读者看到半成品。
- CF/Nginx target 在阶段 4 实现，接口不变。

`LocalDirTarget` 实现约定：

```ts
class LocalDirTarget implements PublishTarget {
  publicBaseUrl() { return env.PUBLIC_BASE_URL } // 本地通常为空

  async write(files: PublishFile[]) {
    for (const f of files) {
      const dest = join(env.PUBLISH_DIR, f.path)
      const tmp = `${dest}.tmp-${crypto.randomUUID()}`
      await mkdir(dirname(dest), { recursive: true })
      await Bun.write(tmp, f.content)
      await rename(tmp, dest) // 同分区原子替换
    }
  }
}
```

- 文件级替换，不整目录 swap，避免发布 A 主播时删除其他主播文件；中间态可接受（观众按 id 直读 config/songs，清单最多滞后一个发布周期）。
- 若实现 `NginxTarget` 的 `releases/<ts>/` + 软链，**每次必须写完整发布根快照**（所有已发布主播），不能只写本次发布的主播目录，否则单主播发布会丢别人文件；见 9.5。
- `streamers.json` 放在 `files` 最后，保证读者看到新 config/songs 后再看到清单。
- 旧背景图文件不立即删；由清理任务按「不被任何 active/published config 引用且超过 7 天」删除。
- 发布失败：删除本次临时文件；已替换的文件可能留下，但 `published_rev` 未更新，重试会覆盖。

### 4.2 `config.json` 投影

| JSON 字段 | 来源 | 规则 |
|---|---|---|
| `title` | `streamers.title` | 必填，非空 |
| `subtitle` | `streamers.subtitle` | 空则省略 |
| `avatar` | `streamers.avatar` | 空则省略 |
| `avatarManual` | `streamers.avatar_manual` | 仅 `true` 时输出 |
| `mobileCols` | `streamers.mobile_cols` | 仅 `=2` 时输出（默认 1） |
| `bg` | active `background_images` | 有则输出 `{mobile, desktop}` |
| `orderTemplate` | `streamers.order_template` | 空则省略 |
| `uid` | `accounts.uid` | 必填 |
| `userProfileUrl` | 派生 | `https://space.bilibili.com/<uid>` |
| `liveroomId` | `streamers.liveroom_id` | 空则省略 |
| `liveUrl` | 派生 | `liveroom_id` 非空时输出 `https://live.bilibili.com/<liveroom_id>`，否则省略 |
| `favicon` | `streamers.favicon` | 空则省略 |
| `theme` | `streamers.theme` | 已调整种子色；空则省略 |
| `themeForced` | `streamers.theme_forced` | 仅 `true` 时输出 |
| `aliases` | `streamer_aliases.alias_display` | 空数组则省略 |
| `songsUpdatedAt` | `streamers.songs_updated_at` | 空则省略 |

背景图 URL：

```ts
function bgUrl(base: string, streamerId: string, hash: string, variant: 'mobile' | 'desktop') {
  return `${base}/bg/${streamerId}/${hash}-${variant}.webp`
}
```

- `PUBLIC_BASE_URL=''` → `/bg/...`（同源）。
- `PUBLIC_BASE_URL='https://data.vupsong.com'` → 绝对 URL。
- 哈希文件名保证换图后不吃旧缓存。

### 4.3 `songs.json` 投影

只输出 active 行，按 `position, id`：

```ts
function projectSong(row: SongRow): PublishedSong {
  return {
    title: row.title,
    singer: row.singer ?? '',
    lang: row.lang ?? '',
    genre: row.genre ?? '',
    ...(nonEmpty(row.sc) && row.sc !== '0' ? { sc: String(row.sc) } : {}),
    ...(nonEmpty(row.paid) ? { paid: row.paid } : {}),
    ...(nonEmpty(row.remark) ? { remark: row.remark } : {}),
    ...(nonEmpty(row.video) ? { video: row.video } : {}),
  }
}
```

- 不输出 `id/position/normalized_title/source/field_provenance/deleted_at/created_at/updated_at`。
- `sc` 统一字符串；`0` 视为无。
- `title/singer/lang/genre` 始终输出字符串（DB 默认空串）。

### 4.4 `streamers.json`

```ts
type ManifestEntry = { id: string; config: PublishedConfig }

function buildManifest(
  published: Array<{ id: string; config: PublishedConfig }>,
): ManifestEntry[] {
  // 顺序由 SQL `ORDER BY (display_order IS NULL), display_order, id` 决定，此处不再按 id 重排
  return published.map(({ id, config }) => ({ id, config }))
}
```

- 只包含 `published_rev > 0` 的主播。
- 其他主播用 `published_config_json`；本次发布的主播用新生成的 config。
- 首页顺序由 SQL `ORDER BY (display_order IS NULL), display_order, id` 决定。
- 观众侧 `LandingPage` 只读 `id + config.title/avatar/uid/aliases`，别删字段。

### 4.5 发布前校验

- `songs.length > 0`。
- `config.title` 非空。
- `uid` 非空（账号存在）。
- 背景图记录存在时，优化文件存在。
- `streamers.json` 可 JSON.parse，数组元素都有 `id/config`。
- 任一失败：不替换发布根，保留上一版。

---

## 5. API 规格

### 5.1 通用约定

- Base URL：`/api`。
- 请求/响应：`application/json; charset=utf-8`；上传用 `multipart/form-data`。
- 字段：camelCase；数据库 snake_case 只在服务端。
- 时间：ISO 8601 UTC（`2026-11-25T01:00:00.000Z`）；`songsUpdatedAt` 是 `YYYY-MM-DD`（Asia/Shanghai）。
- 成功响应：直接返回资源/对象；列表为 `{ items, total, page, pageSize }`。
- 错误响应：

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "参数不合法",
    "details": { "field": "title", "reason": "不能为空" }
  }
}
```

- 认证：`songlist_session` Cookie（`COOKIE_SECURE=true` 时使用 `__Host-songlist_session`，中间件与登出按 `env.COOKIE_SECURE` 读写对应名称）。
- CSRF：登录响应生成并保存 `sessions.csrf_token` 后 Set-Cookie `songlist_csrf`（非 HttpOnly）；写请求校验 `X-CSRF-Token` 等于 cookie 且等于当前 `session.csrf_token`（服务端与会话绑定）。`POST /api/auth/login` 豁免 `X-CSRF-Token` 校验（登录前尚无会话），仍校验 `Origin` / `Sec-Fetch-Site`。
- 所有写请求校验 `Origin` 或 `Sec-Fetch-Site`；生产只允许 `APP_ORIGIN`。
- 分页：`page` 默认 1；`pageSize` 默认 50，最大 200。
- 幂等：发布/恢复/导入应用失败可重试；重复请求加锁返回 409。
- 请求 ID：响应头 `X-Request-Id`。

### 5.2 认证

#### `POST /api/auth/login`

公开。请求（支持 `identifier` 输入主播 ID / B 站 UID / 管理员 `admin`，均不区分大小写；向后兼容旧字段 `uid`）：

```json
{ "identifier": "shio", "password": "********" }
```

成功 200：

```json
{
  "account": {
    "id": 1,
    "uid": "123456",
    "role": "user",
    "mustChangePassword": false
  },
  "streamers": [
    { "id": "shio", "title": "溪璐Shiro的歌单", "dirty": true }
  ]
}
```

- Set-Cookie：`songlist_session=<opaque>; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800[; Secure]`。
- Set-Cookie：`songlist_csrf=<random>; SameSite=Lax; Path=/`（非 HttpOnly）。
- 更新 `accounts.last_login_at`。
- 失败：401 `INVALID_CREDENTIALS`；403 `ACCOUNT_DISABLED`；429 `RATE_LIMITED`。
- 失败写审计 `login_failed`（uid/IP/原因），成功不强制写。

#### `POST /api/auth/logout`

需要会话。204；`sessions.revoked_at=now`；清 Cookie。

#### `GET /api/auth/me`

需要会话。200：

```json
{
  "account": {
    "id": 1,
    "uid": "123456",
    "role": "user",
    "mustChangePassword": false
  },
  "streamers": [
    { "id": "shio", "title": "溪璐Shiro的歌单", "dirty": true }
  ]
}
```

- 若 `songlist_csrf` 缺失，从当前 `session.csrf_token` 原样重新下发。

#### `POST /api/auth/password`

需要会话。请求：

```json
{ "currentPassword": "old", "newPassword": "new-strong-password" }
```

- 204；`must_change_password=0`；吊销其他会话（当前保留）；写审计 `password_changed`。
- 新密码规则：8–128 字符；不能等于 UID；不能与旧密码相同；拒绝常见弱密码（内置小表即可）。

- 管理员建议启用 TOTP 2FA；**v1 不实现**，先要求管理员使用长且唯一的密码；2FA 作为后续独立任务（不阻塞 MVP）。

### 5.3 主播

#### `GET /api/streamers`

需要会话。普通账号返回自己的一个；管理员返回全部。

```json
[
  {
    "id": "shio",
    "title": "溪璐Shiro的歌单",
    "accountUid": "123456",
    "songCount": 1104,
    "dataRev": 12,
    "publishedRev": 10,
    "dirty": true,
    "lastPublishedAt": "2026-11-20T12:00:00.000Z",
    "updatedAt": "2026-11-25T01:00:00.000Z"
  }
]
```

#### `GET /api/streamers/:id`

需要会话，本人或管理员。200：

```json
{
  "id": "shio",
  "title": "溪璐Shiro的歌单",
  "subtitle": "雪精灵の宝库",
  "avatar": "https://...",
  "avatarManual": false,
  "mobileCols": 1,
  "orderTemplate": "点歌 {title} {singer}",
  "liveroomId": "32408436",
  "favicon": "",
  "theme": "#B9CDF6",
  "themeForced": true,
  "aliases": [],
  "songsUpdatedAt": "2026-11-15",
  "account": { "id": 1, "uid": "3546655741708943" },
  "background": {
    "id": 3,
    "hash": "abc123",
    "width": 1920,
    "height": 1080,
    "bytes": 84213,
    "mobileUrl": "/bg/shio/abc123-mobile.webp",
    "desktopUrl": "/bg/shio/abc123-desktop.webp",
    "createdAt": "2026-11-10T00:00:00.000Z"
  },
  "songCount": 1104,
  "dataRev": 12,
  "publishedRev": 10,
  "dirty": true,
  "lastPublishedAt": "2026-11-20T12:00:00.000Z",
  "createdAt": "2026-11-01T00:00:00.000Z",
  "updatedAt": "2026-11-25T01:00:00.000Z"
}
```

- `background` 无则为 `null`。

#### `PATCH /api/streamers/:id`

需要会话，本人或管理员。请求字段全部可选：

```json
{
  "title": "新标题",
  "subtitle": "副标题",
  "avatar": "https://...",
  "avatarManual": true,
  "mobileCols": 2,
  "orderTemplate": "点歌 {title}",
  "liveroomId": "32408436",
  "favicon": "https://...",
  "theme": "#1677FF",
  "themeForced": false,
  "aliases": ["鸡蛋饼", "bing"]
}
```

规则：

- `title` 1–100；`subtitle` ≤ 200；`orderTemplate` ≤ 200。
- `mobileCols` 1/2；`theme` 匹配 `^#?([0-9a-f]{3}|[0-9a-f]{6})$/i`。
- `theme` 写入规则：最终 `themeForced=false` 时存 `deriveSeed(nextTheme)`（包括仅把 `themeForced` 从 `true` 改为 `false` 而未传 `theme` 的场景，需对库内现有 `theme` 重算）；最终 `themeForced=true` 时存原色。
- `aliases` 每项 1–32；NFKC + lowercase 后唯一；冲突 409 `DUPLICATE_ALIAS`。
- 不能改 `uid`；不能改 `displayOrder`（管理员走单独接口）。
- 成功返回同 `GET`；`data_rev+1`。
- 普通账号只能改自己；管理员任意。

#### `PUT /api/admin/streamers/order`

管理员。请求：

```json
{ "ids": ["xyb", "bing", "zao"] }
```

- 必须包含全部主播且不重复；写 `display_order = 10,20,30...`。
- 所有主播 `data_rev+1`（首页清单变了）。
- 204。

#### `GET /api/streamers/:id/tags`

需要会话，本人或管理员。返回拆分后的计数：

```json
{
  "languages": [{ "name": "国语", "count": 600 }],
  "genres": [{ "name": "流行", "count": 400 }],
  "paid": { "paid": 120, "free": 984 }
}
```

- 与观众侧 `songLangs/songTags` 同一套分隔符语义。
- 空值/「未知」不进入可筛选列表（与前端一致）。

#### `GET /api/streamers/:id/export.xlsx`

需要会话，本人或管理员。返回 Excel 文件（`Content-Disposition: attachment`）。

- 用 `public/songlist.xlsx` 模板 + ExcelJS 写入。
- 文件名 `<id>-songs.xlsx`。
- 阶段 3 再实现，但接口先定。

### 5.4 歌曲

#### `GET /api/streamers/:id/songs`

需要会话，本人或管理员。Query：

| 参数 | 说明 |
|---|---|
| `keyword` | 歌名/歌手包含匹配，忽略大小写 |
| `tag` | 标签名 |
| `tagKind` | `language` / `genre` / `paid` / `free` |
| `page` / `pageSize` | 分页 |
| `includeDeleted` | `true` 时包含软删 |

响应：

```json
{
  "items": [
    {
      "id": 42,
      "position": 10,
      "title": "晴天",
      "singer": "周杰伦",
      "lang": "国语",
      "genre": "流行",
      "sc": null,
      "paid": null,
      "remark": null,
      "video": null,
      "source": "manual",
      "fieldProvenance": { "title": "manual" },
      "deletedAt": null,
      "updatedAt": "2026-11-25T01:00:00.000Z"
    }
  ],
  "total": 1104,
  "page": 1,
  "pageSize": 50
}
```

- `tag` 过滤在应用层做（先取该主播 active 歌曲，拆分过滤，再分页）；千行可接受。`tagKind` 为 `paid` / `free` 时 `tag` 可省略，按与观众侧相同的 `isPaid` 规则（`!!paid || (!!sc && Number(sc) > 0)`）过滤。
- `keyword` 走 SQL `LIKE`。
- 默认只返回 active。

#### `POST /api/streamers/:id/songs`

请求：

```json
{
  "title": "晴天",
  "singer": "周杰伦",
  "lang": "国语",
  "genre": "流行",
  "sc": null,
  "paid": null,
  "remark": null,
  "video": null
}
```

- `title` 必填 1–200；其他 ≤ 500。
- `position` 自动取当前最大 +10（空则 10）。
- `source='manual'`，所有非空字段 provenance=`manual`。
- 同名检查：返回 `warnings: [{ code: "DUPLICATE_TITLE", songIds: [1,2] }]`，**仍然创建**。
- 201 返回完整 song 对象。
- `data_rev+1`，`songs_updated_at=今天`。

#### `PATCH /api/streamers/:id/songs/:songId`

请求字段全部可选；`null` 表示清空可选字段：

```json
{ "title": "晴天", "singer": "周杰伦", "paid": null }
```

- `title` 不可清空。
- 修改的字段 provenance=`manual`。
- 同名检查同上，只提示。
- 200 返回完整 song；`data_rev+1`，`songs_updated_at=今天`。

#### `DELETE /api/streamers/:id/songs/:songId`

- 软删：`deleted_at=now`；204。
- `data_rev+1`，`songs_updated_at=今天`。
- 不物理删除。

#### `POST /api/streamers/:id/songs/:songId/restore`

- 清空 `deleted_at`；200 返回 song。
- `data_rev+1`，`songs_updated_at=今天`。

#### `POST /api/streamers/:id/songs/reorder`

请求：

```json
{ "orderedIds": [42, 41, 40] }
```

- 必须等于当前**全部 active** 歌曲 id（不多不少、不重复）；否则 422 `VALIDATION_ERROR`。
- 事务内按数组序写 `position = 10, 20, 30...`。
- 200 返回 `{ "updated": 3, "dataRev": 13 }`。
- 软删歌曲的 position 不动。

### 5.5 来源与导入

#### `GET /api/streamers/:id/sources`

需要会话，本人或管理员。200：

```json
[
  {
    "id": 1,
    "type": "starlwr",
    "label": "songlist.cc",
    "config": { "host": "shio.songlist.cc", "uid": "514442152" },
    "lastSyncAt": "2026-11-20T00:00:00.000Z",
    "lastStatus": "ok",
    "lastError": null,
    "enabled": true
  }
]
```

#### `POST /api/streamers/:id/sources`

请求：

```json
{
  "type": "starlwr",
  "label": "songlist.cc",
  "config": { "host": "shio.songlist.cc", "uid": "514442152" }
}
```

或：

```json
{
  "type": "2some",
  "label": "2some",
  "config": {
    "slug": "moling",
    "nextActionId": "78614605db2f148df9c8a95462058ea4345b734082"
  }
}
```

- 同一主播同 type 只能一个；冲突 409。
- `starlwr` 校验 host 白名单 + uid 数字；`2some` 校验 slug。
- `2some` 的 `config.nextActionId` 是上游 Next.js action 标识，**会随上游改版变化**，必须从配置读取、允许管理员在后台更新；不要写死在 adapter 代码里。旧固定值只作为新建来源时的默认填充。
- 201 返回 source。

#### `PATCH /api/streamers/:id/sources/:sourceId`

- 可改 `label`、`config`、`enabled`；校验同上。
- 200 返回 source。

#### `DELETE /api/streamers/:id/sources/:sourceId`

- 204；历史 `import_batches` 保留（`source_id` SET NULL）。

#### `GET /api/streamers/:id/imports`

需要会话，本人或管理员。分页返回批次历史（只展示，不支持回滚）：

```json
{
  "items": [
    {
      "id": 7,
      "sourceType": "excel",
      "mode": "append",
      "status": "applied",
      "stats": { "added": 1, "updated": 1, "skipped": 0, "deleted": 0 },
      "createdAt": "2026-11-25T00:00:00.000Z",
      "appliedAt": "2026-11-25T00:01:00.000Z"
    }
  ],
  "total": 1,
  "page": 1,
  "pageSize": 50
}
```

#### `POST /api/streamers/:id/imports/excel-simple`（阶段 1 临时直写版）

需要会话，本人或管理员；阶段 3 完整导入向导上线后下线。`multipart/form-data`：

| 字段 | 说明 |
|---|---|
| `file` | `.xlsx`，≤ 5MB |
| `mode` | `append` / `replace`，默认 `append` |
| `confirm` | `mode='replace'` 时必须等于主播 id |

- 不写 `import_staging`，用 `ExcelJS` 解析后在 `tryStreamerLock` + 单事务内直接写入 `songs`（`append` 追加到末尾、`replace` 软删全部旧歌后按导入序写入），`data_rev+1`，`songs_updated_at=今天`；`replace` 写审计 `import_replaced`。
- 空导入直接 422；不自动发布。200 返回 `{ stats: { added, deleted }, dataRev }`。

#### `POST /api/streamers/:id/imports/excel`（阶段 3）

需要会话，本人或管理员。`multipart/form-data`：

| 字段 | 说明 |
|---|---|
| `file` | `.xlsx`，≤ 5MB |
| `mode` | `append` / `replace`，默认 `append` |
| `syncConfig` | `true` / `false`，默认 `false`（可作为预览默认勾选状态；实际以 `/apply` 为准） |

201：

```json
{
  "batchId": 7,
  "status": "previewed",
  "summary": {
    "total": 100,
    "new": 80,
    "duplicateRows": 20,
    "conflictGroups": 5,
    "warnings": 2
  }
}
```

错误：

- 413 `PAYLOAD_TOO_LARGE`；415 `UNSUPPORTED_MEDIA_TYPE`；422 `VALIDATION_ERROR`（表头/行数）。
- 409 `IMPORT_LOCKED`。

#### `POST /api/streamers/:id/imports/source`

请求：

```json
{
  "sourceType": "starlwr",
  "sourceId": 1,
  "mode": "append",
  "syncConfig": false
}
```

- `sourceType`：`starlwr` / `2some`。
- `sourceId` 必须属于该主播。
- 返回同 Excel。
- 上游失败：502 `UPSTREAM_ERROR`，写入 `import_sources.last_error`。

#### `GET /api/imports/:batchId`

需要会话，本人或管理员。Query：`page`、`pageSize`、`q`（按规范化歌名过滤）、`filter`（`conflicts` | `all`，默认 `conflicts` 只返回有批内重复或库内同名的分组，`total` 为过滤后的分组总数）。

200：

```json
{
  "batch": {
    "id": 7,
    "streamerId": "shio",
    "sourceType": "excel",
    "mode": "append",
    "status": "previewed",
    "createdAt": "2026-11-25T01:00:00.000Z"
  },
  "summary": {
    "total": 100,
    "new": 80,
    "duplicateRows": 20,
    "conflictGroups": 5,
    "warnings": 2
  },
  "groups": [
    {
      "normalizedTitle": "晴天",
      "rows": [
        {
          "rowNo": 12,
          "raw": { "title": "晴天", "singer": "周杰伦", "lang": "国语", "genre": "流行" },
          "decision": "pending",
          "matchedSongIds": [42]
        }
      ],
      "matches": [
        {
          "songId": 42,
          "title": "晴天",
          "singer": "周杰伦",
          "lang": "国语",
          "genre": "流行",
          "sc": null,
          "paid": null,
          "remark": null,
          "position": 30
        }
      ]
    }
  ],
  "total": 5,
  "page": 1,
  "pageSize": 50,
  "configPatch": {
    "title": "新标题",
    "theme": "#1677FF"
  },
  "warnings": ["第 18 行：歌手为空，已填「未知」"]
}
```

#### `POST /api/imports/:batchId/apply`

请求：

```json
{
  "decisions": [
    {
      "rowNo": 12,
      "decision": "reuse",
      "matchedSongId": 42,
      "overrides": ["singer", "lang"]
    }
  ],
  "syncConfig": false
}
```

- `decision`：`skip` / `add_anyway` / `reuse` / `force_new`。
- `decisions` 可省略/只传部分；省略的行由 `computeImportDecisions` 补推荐值；补完后仍为 `pending` 的行（批内重复的第 2+ 行、或 1:N 库内同名行）必须显式给 decision，否则 422 `IMPORT_PENDING_DECISIONS`。
- `reuse` 必须给 `matchedSongId`，且属于该主播。
- `overrides` 是允许覆盖 `manual` 的字段名数组。
- 应用后 200：

```json
{
  "batchId": 7,
  "stats": { "added": 1, "updated": 1, "skipped": 0, "deleted": 0 },
  "dataRev": 13
}
```

- 不自动发布。
- 全量覆盖写审计 `import_replaced`；追加不写。
- 应用阶段单事务；失败全部回滚。
- 批次过期（`expires_at < now`）→ 410 `IMPORT_EXPIRED`。

#### `DELETE /api/imports/:batchId`

- 取消预览；204；staging 保留到清理任务或立即删（推荐立即删）。

### 5.6 备份

#### `GET /api/streamers/:id/backups`

需要会话，本人或管理员。200：

```json
{
  "items": [
    { "id": 3, "createdAt": "2026-11-25T00:00:00.000Z", "songCount": 1104 },
    { "id": 2, "createdAt": "2026-11-20T00:00:00.000Z", "songCount": 1090 }
  ]
}
```

- 最多 2 条，按 `created_at DESC, id DESC`。
- 无备份返回空数组。

#### `POST /api/streamers/:id/backups/:backupId/restore`

请求：

```json
{ "confirm": "shio" }
```

- `confirm` 必须等于主播 id；否则 422。
- 200：

```json
{ "dataRev": 14, "songCount": 1104, "publishedRev": 10 }
```

- 只改 songs；不自动发布；`published_rev` 不变。
- 写审计 `restored`。
- 失败回滚，旧数据不变。

### 5.7 发布

#### `POST /api/streamers/:id/publish`

需要会话，本人或管理员。无请求体。200：

```json
{
  "streamerId": "shio",
  "publishedRev": 12,
  "songCount": 1104,
  "publishedAt": "2026-11-25T01:00:00.000Z",
  "publicBaseUrl": "/",
  "unchanged": false
}
```

- 空歌单：422 `PUBLISH_BLOCKED_EMPTY`。
- 加锁失败：409 `PUBLISH_LOCKED`。
- 发布前自动备份；失败不更新 `published_rev`。
- 写审计 `published`。

#### `POST /api/publish`

管理员。请求可选：

```json
{ "streamerIds": ["shio", "bing"] }
```

- 不传则发布全部。
- 逐个发布；部分失败：

```json
{
  "results": [
    { "streamerId": "shio", "ok": true, "publishedRev": 12 },
    { "streamerId": "bing", "ok": false, "error": "PUBLISH_BLOCKED_EMPTY" }
  ],
  "failed": ["bing"]
}
```

- 全成功 200；部分失败 207；全失败 500。
- 顺序按 `display_order, id`。

### 5.8 背景图

#### `POST /api/streamers/:id/backgrounds`

需要会话，本人或管理员。`multipart/form-data` 字段 `file`。

201：

```json
{
  "background": {
    "id": 4,
    "hash": "def456",
    "width": 1920,
    "height": 1080,
    "bytes": 84213,
    "mobileUrl": "/bg/shio/def456-mobile.webp",
    "desktopUrl": "/bg/shio/def456-desktop.webp",
    "createdAt": "2026-11-25T01:00:00.000Z"
  },
  "dataRev": 13
}
```

- 旧 active 变 archived；文件移入 `archive/`。
- 不自动发布；页面显示未发布。
- 错误：413 `IMAGE_TOO_LARGE`（>5MB 或像素超限）、422 `IMAGE_INVALID`、422 `QUOTA_EXCEEDED`、415 `UNSUPPORTED_MEDIA_TYPE`。

#### `DELETE /api/streamers/:id/backgrounds`

- 当前 active 标 archived；`data_rev+1`；204。
- 不写审计（按主文档决策）。
- 不删除文件（归档）。

### 5.9 管理员

#### `GET /api/admin/accounts`

管理员。Query：`q`、`page`、`pageSize`。200：

```json
{
  "items": [
    {
      "id": 1,
      "uid": "123456",
      "role": "admin",
      "status": "active",
      "lastLoginAt": "2026-11-25T01:00:00.000Z",
      "createdAt": "2026-11-01T00:00:00.000Z",
      "streamer": null
    },
    {
      "id": 2,
      "uid": "789012",
      "role": "user",
      "status": "active",
      "lastLoginAt": null,
      "createdAt": "2026-11-02T00:00:00.000Z",
      "streamer": { "id": "shio", "title": "溪璐Shiro的歌单" }
    }
  ],
  "total": 2,
  "page": 1,
  "pageSize": 50
}
```

#### `POST /api/admin/streamers`

管理员。创建账号 + 主播（事务）：

```json
{
  "id": "newstreamer",
  "uid": "123456789",
  "title": "新主播的歌单",
  "password": "可选；不传则服务端生成"
}
```

201：

```json
{
  "streamer": { "id": "newstreamer", "title": "新主播的歌单" },
  "account": { "id": 3, "uid": "123456789" },
  "initialPassword": "x7Kp2mQ9vR4t"
}
```

- `initialPassword` 只返回一次；库里只存 hash。
- 写审计 `account_changed`（detail: create_streamer）。
- 冲突：409 `DUPLICATE_UID` / `DUPLICATE_STREAMER_ID`。
- `id` 必须符合小写 slug；`uid` 必须数字。

#### `POST /api/admin/accounts`

管理员。创建管理员账号：

```json
{ "uid": "999999", "password": "可选" }
```

- 201 返回 account + `initialPassword`。
- 写审计 `account_changed`。
- 普通主播账号请走 `POST /admin/streamers`，避免出现「有账号没主播」的悬空账号。

#### `PATCH /api/admin/accounts/:id`

管理员。请求：

```json
{ "action": "reset_password" }
```

或：

```json
{ "action": "disable" }
```

或：

```json
{ "action": "enable" }
```

或：

```json
{ "action": "change_uid", "uid": "123456" }
```

- `reset_password` 200 `{ "initialPassword": "..." }`；同步置 `must_change_password = 1` 并吊销该账号全部现有会话；写审计 `password_changed`。
- `disable` / `enable` 204；写审计 `account_changed`；禁用时吊销该账号所有会话。
- `change_uid` 200 account；写审计 `account_changed`；不能与其他账号重复。
- 不能禁用自己；不能把最后一个管理员禁用（保留至少一个 active admin）。

#### `GET /api/admin/audit`

管理员。Query：`action`、`from`、`to`、`page`、`pageSize`。200：

```json
{
  "items": [
    {
      "id": 1,
      "actor": { "id": 1, "uid": "123456", "role": "admin" },
      "action": "published",
      "targetType": "streamer",
      "targetId": "shio",
      "detail": { "publishedRev": 12, "songCount": 1104 },
      "ip": "1.2.3.4",
      "createdAt": "2026-11-25T01:00:00.000Z"
    }
  ],
  "total": 1,
  "page": 1,
  "pageSize": 50
}
```

### 5.10 健康检查

#### `GET /api/health`

公开。200：

```json
{ "ok": true, "version": "0.1.0", "db": "ok", "uptime": 12345 }
```

- 不返回路径、密钥、表名。

### 5.11 权限矩阵

| 接口 | 未登录 | user | admin |
|---|---|---|---|
| `POST /auth/login` | ✅ | ✅ | ✅ |
| `GET /health` | ✅ | ✅ | ✅ |
| `GET /auth/me` | ❌ | ✅ 自己 | ✅ |
| `POST /auth/password` | ❌ | ✅ 自己 | ✅ |
| `GET /streamers` | ❌ | 自己的 | 全部 |
| `GET /streamers/:id` | ❌ | 自己 | 任意 |
| `PATCH /streamers/:id` | ❌ | 自己 | 任意 |
| `GET/POST/PATCH/DELETE songs` | ❌ | 自己 | 任意 |
| `POST /songs/reorder` | ❌ | 自己 | 任意 |
| `GET /tags` / `GET /export.xlsx` | ❌ | 自己 | 任意 |
| `GET/POST/PATCH/DELETE sources` | ❌ | 自己 | 任意 |
| `GET /imports`（批次历史） | ❌ | 自己 | 任意 |
| `POST /imports/*`（含 `excel-simple`） | ❌ | 自己 | 任意 |
| `GET/POST backups` | ❌ | 自己 | 任意 |
| `POST /streamers/:id/publish` | ❌ | 自己 | 任意 |
| `POST /publish` | ❌ | ❌ | ✅ |
| `POST/DELETE /streamers/:id/backgrounds` | ❌ | 自己 | 任意 |
| `POST /admin/streamers` | ❌ | ❌ | ✅ |
| `PUT /admin/streamers/order` | ❌ | ❌ | ✅ |
| `/admin/*` | ❌ | ❌ | ✅ |

### 5.12 错误码

| code | HTTP | 说明 |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Zod/业务校验失败 |
| `UNAUTHORIZED` | 401 | 无会话/过期 |
| `INVALID_CREDENTIALS` | 401 | UID 或密码错误 |
| `ACCOUNT_DISABLED` | 403 | 账号禁用 |
| `PASSWORD_CHANGE_REQUIRED` | 403 | 首登未改密 |
| `FORBIDDEN` | 403 | 无权访问该主播/资源 |
| `NOT_FOUND` | 404 | 资源不存在 |
| `DUPLICATE_UID` | 409 | UID 已存在 |
| `DUPLICATE_STREAMER_ID` | 409 | id 已存在 |
| `DUPLICATE_ALIAS` | 409 | 别名冲突 |
| `CONFLICT` | 409 | 通用冲突（版本/状态） |
| `PUBLISH_LOCKED` | 409 | 正在发布 |
| `IMPORT_LOCKED` | 409 | 正在导入 |
| `IMPORT_EXPIRED` | 410 | staging 已过期 |
| `PUBLISH_BLOCKED_EMPTY` | 422 | 歌单为空，禁止发布 |
| `IMPORT_PENDING_DECISIONS` | 422 | 还有 pending 决策 |
| `PAYLOAD_TOO_LARGE` | 413 | 请求体/文件超限 |
| `IMAGE_TOO_LARGE` | 413 | 图片 >5MB 或像素超限 |
| `QUOTA_EXCEEDED` | 422 | 原图总量超配额 |
| `IMAGE_INVALID` | 422 | 图片解码/格式失败 |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | 非 xlsx/图片 |
| `RATE_LIMITED` | 429 | 触发限流 |
| `UPSTREAM_ERROR` | 502 | starlwr/2some 抓取失败 |
| `DB_BUSY` | 503 | SQLite busy |
| `INTERNAL` | 500 | 未捕获错误 |

### 5.13 Zod schema 示例

```ts
import { z } from 'zod'

export const uidSchema = z.string().regex(/^\d{1,20}$/, 'UID 必须是数字')

export const loginSchema = z.object({
  uid: uidSchema,
  password: z.string().min(1).max(128),
})

export const passwordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(8).max(128),
})

// 表单清空可选字段时常传空串 ""，统一转为 null，避免触发 url/regex 校验失败
const emptyToNull = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v), schema)

export const streamerPatchSchema = z.object({
  title: z.string().trim().min(1).max(100).optional(),
  subtitle: emptyToNull(z.string().max(200).nullable()).optional(),
  avatar: emptyToNull(z.string().url().max(1000).nullable()).optional(),
  avatarManual: z.boolean().optional(),
  mobileCols: z.union([z.literal(1), z.literal(2)]).optional(),
  orderTemplate: emptyToNull(z.string().max(200).nullable()).optional(),
  liveroomId: emptyToNull(z.string().max(32).nullable()).optional(),
  favicon: emptyToNull(z.string().max(1000).nullable()).optional(),
  theme: emptyToNull(z.string().regex(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i).nullable()).optional(),
  themeForced: z.boolean().optional(),
  aliases: z.array(z.string().trim().min(1).max(32)).max(20).optional(),
})

export const songCreateSchema = z.object({
  title: z.string().trim().min(1).max(200),
  singer: z.string().max(500).optional(),
  lang: z.string().max(100).optional(),
  genre: z.string().max(200).optional(),
  sc: emptyToNull(z.string().max(32).nullable()).optional(),
  paid: emptyToNull(z.string().max(200).nullable()).optional(),
  remark: emptyToNull(z.string().max(1000).nullable()).optional(),
  video: emptyToNull(z.string().max(200).nullable()).optional(),
})

export const songPatchSchema = songCreateSchema.partial()

export const reorderSchema = z.object({
  orderedIds: z.array(z.number().int().positive()).min(1),
})

export const importApplySchema = z.object({
  decisions: z.array(z.object({
    rowNo: z.number().int().positive(),
    decision: z.enum(['skip', 'add_anyway', 'reuse', 'force_new']),
    matchedSongId: z.number().int().positive().nullable().optional(),
    overrides: z.array(z.enum(['title', 'singer', 'lang', 'genre', 'sc', 'paid', 'remark', 'video'])).optional(),
  })).optional().default([]),
  syncConfig: z.boolean().optional().default(false),
})

export const restoreSchema = z.object({
  confirm: z.string().min(1),
})

export const createStreamerSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,31}$/),
  uid: uidSchema,
  title: z.string().trim().min(1).max(100),
  password: z.string().min(8).max(128).optional(),
})

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
})
```

- 默认 `.strip()` 未知字段；不要 `.passthrough()`。
- `null` 与 `undefined` 语义：`undefined` 不改；`null` 清空可选字段。

### 5.14 限流与锁

| 动作 | 限制 |
|---|---|
| 登录 | 5 次/分钟/IP+UID；20 次/小时 |
| 普通写 | 120 次/分钟/账号 |
| 上传背景 | 10 次/分钟/账号 |
| 发布 | 10 次/分钟/主播 |
| 创建导入 | 5 次/分钟/主播 |
| 导入应用 | 2 次/分钟/主播 |

- 限流用进程内 Map（单实例足够）；键含账号/IP/路由。
- 锁返回 409；前端提示「操作进行中，请稍后」。
- 所有锁在 `finally` 释放。

## 6. 核心流程与算法

> 以下伪代码描述顺序与事务边界；实现时拆到对应 service。

### 6.1 登录与会话

```ts
async function login(uid: string, password: string, ip: string) {
  rateLimit.login(ip, uid)

  const account = db.select().from(accounts).where(eq(accounts.uid, uid)).get()
  const passwordOk = account ? await Bun.password.verify(password, account.password_hash) : false
  if (!account || !passwordOk) {
    insertAudit({ action: 'login_failed', actorId: account?.id ?? null, actorRole: 'system', ip,
      detail: { uid, reason: account ? 'bad_password' : 'unknown_uid' } })
    throw new AppError('INVALID_CREDENTIALS', 401, '账号或密码错误')
  }
  if (account.status !== 'active') {
    insertAudit({ action: 'login_failed', actorId: account.id, actorRole: 'system', ip,
      detail: { uid, reason: 'disabled' } })
    throw new AppError('ACCOUNT_DISABLED', 403, '账号已禁用，请联系管理员')
  }

  const token = randomToken(32)
  const tokenHash = sha256(token)
  const csrfToken = randomToken(24)
  const expiresAt = addDays(new Date(), env.SESSION_TTL_DAYS)

  db.transaction((tx) => {
    tx.insert(sessions).values({ tokenHash, accountId: account.id, csrfToken, expiresAt, createdAt: nowIso(), ip }).run()
    tx.update(accounts).set({ lastLoginAt: nowIso(), updatedAt: nowIso() }).where(eq(accounts.id, account.id)).run()
  })

  const sessionCookieName = env.COOKIE_SECURE ? '__Host-songlist_session' : 'songlist_session'
  setCookie(sessionCookieName, token, { httpOnly: true, secure: env.COOKIE_SECURE, sameSite: 'Lax', maxAge: ... })
  setCookie('songlist_csrf', csrfToken, { httpOnly: false, secure: env.COOKIE_SECURE, sameSite: 'Lax' })

  return { account: publicAccount(account), streamers: listAccessibleStreamers(account) }
}
```

规则：

- 会话查库每次请求都查（可加 60s 内存缓存，v1 不做）。
- `must_change_password` 在中间件拦截；只放行 me/password/logout。
- 登录失败不区分「UID 不存在」和「密码错」。
- 改密成功吊销其他会话；当前会话保留。

### 6.2 歌曲 CRUD 与排序

**创建**

```ts
async function createSong(streamerId, input, actor) {
  return withStreamerLock(streamerId, () => {
    const title = input.title.trim()
    const normalizedTitle = normalizeTitle(title)
    const maxPos = db.select({ max: max(songs.position) })
      .from(songs).where(and(eq(songs.streamerId, streamerId), isNull(songs.deletedAt))).get()?.max ?? 0

    const id = db.transaction((tx) => {
      const result = tx.insert(songs).values({
        streamerId,
        position: maxPos + 10,
        title,
        normalizedTitle,
        singer: input.singer ?? '',
        lang: input.lang ?? '',
        genre: input.genre ?? '',
        sc: input.sc ?? null,
        paid: input.paid ?? null,
        remark: input.remark ?? null,
        video: input.video ?? null,
        source: 'manual',
        fieldProvenance: JSON.stringify(manualProvenance(input)),
        createdAt: nowIso(),
        updatedAt: nowIso(),
      }).run()
      bumpDataRev(tx, streamerId, { songsUpdatedAt: today() })
      return Number(result.lastInsertRowid)
    })

    const duplicates = findSameTitle(streamerId, normalizedTitle, id)
    return { song: getSong(id), warnings: duplicates.length ? [{ code: 'DUPLICATE_TITLE', songIds: duplicates }] : [] }
  })
}
```

**编辑**

- 字段省略 = 不改；`null` = 清空可选字段；空字符串按业务决定（`title` 不允许）。
- 修改的字段 `provenance[field]='manual'`。
- 标题改了要重算 `normalized_title`。
- 事务更新 + `data_rev+1` + `songs_updated_at=今天`。

**软删/恢复**

```sql
UPDATE songs SET deleted_at = ?, updated_at = ? WHERE id = ? AND streamer_id = ?;
UPDATE songs SET deleted_at = NULL, updated_at = ? WHERE id = ? AND streamer_id = ?;
```

**重排**

```ts
function reorder(streamerId, orderedIds) {
  return withStreamerLock(streamerId, () => {
    const active = db.select({ id: songs.id }).from(songs)
      .where(and(eq(songs.streamerId, streamerId), isNull(songs.deletedAt))).all()
    const activeSet = new Set(active.map(x => x.id))
    if (orderedIds.length !== active.length || new Set(orderedIds).size !== orderedIds.length
        || orderedIds.some(id => !activeSet.has(id))) {
      throw new AppError('VALIDATION_ERROR', 422, '排序列表必须覆盖全部未删除歌曲')
    }

    db.transaction((tx) => {
      orderedIds.forEach((id, i) => {
        tx.update(songs).set({ position: (i + 1) * 10, updatedAt: nowIso() })
          .where(and(eq(songs.id, id), eq(songs.streamerId, streamerId))).run()
      })
      bumpDataRev(tx, streamerId, { songsUpdatedAt: today() })
    })
    return { updated: orderedIds.length }
  })
}
```

### 6.3 发布

```ts
async function publishStreamer(streamerId: string, actor: Account) {
  return tryStreamerLock(streamerId, 'PUBLISH_LOCKED', '该主播正在发布或执行写操作', async () => {
    const startRev = getStreamer(streamerId).dataRev
    const streamer = getStreamerWithAccount(streamerId)
    const allSongs = db.select().from(songs).where(eq(songs.streamerId, streamerId)).all()
    const activeSongs = allSongs.filter(s => !s.deletedAt).sort(byPositionThenId)

    if (activeSongs.length === 0) throw new AppError('PUBLISH_BLOCKED_EMPTY', 422, '歌单为空，不能发布')
    if (!streamer.title.trim()) throw new AppError('VALIDATION_ERROR', 422, '标题不能为空')

    await createSongBackupIfChanged(streamerId, allSongs)

    const base = target.publicBaseUrl()
    const bg = getActiveBackground(streamerId)
    const config = buildPublishedConfig({ streamer, account: streamer.account, aliases, bg, base })
    const songsJson = activeSongs.map(projectSong)
    const manifest = buildManifestForPublish(streamerId, config)

    const files = [
      ...bgFiles(bg, base),
      file(`streamers/${streamerId}/config.json`, json(config), 'application/json', NO_CACHE),
      file(`streamers/${streamerId}/songs.json`, json(songsJson), 'application/json', NO_CACHE),
      file('streamers.json', json(manifest), 'application/json', NO_CACHE),
    ]
    validatePublishFiles(files, config, songsJson)

    await target.write(files) // 临时目录 + rename / 上传

    db.transaction((tx) => {
      tx.update(streamers).set({
        publishedRev: startRev,
        publishedConfigJson: JSON.stringify(config),
        lastPublishedAt: nowIso(),
        updatedAt: nowIso(),
      }).where(eq(streamers.id, streamerId)).run()
      insertAuditTx(tx, { action: 'published', actorId: actor.id, actorRole: actor.role,
        targetType: 'streamer', targetId: streamerId,
        detail: { publishedRev: startRev, songCount: activeSongs.length } })
    })

    return { streamerId, publishedRev: startRev, songCount: activeSongs.length,
      publicBaseUrl: base, publishedAt: nowIso(), unchanged: startRev === streamer.publishedRev }
  })
}
```

关键点：

- **锁内读 + 写**：保证生成文件期间数据不变。
- **先写文件，后更新 DB**：DB 更新失败时文件已上线但 `published_rev` 仍旧，重试幂等。
- **`published_rev` 用开始快照**：如果外部绕过锁改了数据，发布后仍 dirty。
- **失败保留上一版**：`target.write` 必须原子；临时目录清理。
- **空歌单**：422，不写文件。
- **备份**：在生成文件前；失败不影响旧发布。

### 6.4 发布前备份

```ts
async function createSongBackupIfChanged(streamerId: string, allSongs: SongRow[]) {
  const payload = stableStringify(allSongs.map(songRowForBackup))
  const hash = sha256(payload)

  const latest = db.select().from(songBackups)
    .where(eq(songBackups.streamerId, streamerId))
    .orderBy(desc(songBackups.createdAt), desc(songBackups.id)).get()
  if (latest?.hash === hash) return

  db.transaction((tx) => {
    tx.insert(songBackups).values({
      streamerId, createdAt: nowIso(), songsJson: payload, hash,
      songCount: allSongs.length, formatVersion: 1,
    }).onConflictDoNothing().run()

    const keep = tx.select({ id: songBackups.id }).from(songBackups)
      .where(eq(songBackups.streamerId, streamerId))
      .orderBy(desc(songBackups.createdAt), desc(songBackups.id)).limit(2).all()
    tx.delete(songBackups).where(and(
      eq(songBackups.streamerId, streamerId),
      notInArray(songBackups.id, keep.map(x => x.id)),
    )).run()
  })
}
```

- `stableStringify`：对象字段按固定顺序、数组按 id 排序；避免 JSON 键顺序导致 hash 抖动。
- 包含软删行（完整状态）。
- `UNIQUE(streamer_id, hash)` + `onConflictDoNothing`：相同快照不重复。
- 只保留 2 条，按创建时间取最近两条。
- 边界：**纯恢复后直接发布**时，歌单内容与已有备份相同，`onConflictDoNothing` 不会插入新行，也不会挤掉历史；**恢复后又编辑再发布**才会生成新快照，并按保留 2 条淘汰最旧的一条（预期行为）。

### 6.5 恢复

```ts
async function restoreBackup(streamerId: string, backupId: number, actor: Account) {
  return withStreamerLock(streamerId, () => {
    const backup = db.select().from(songBackups)
      .where(and(eq(songBackups.id, backupId), eq(songBackups.streamerId, streamerId))).get()
    if (!backup) throw new AppError('NOT_FOUND', 404, '备份不存在')
    if (backup.formatVersion !== 1) throw new AppError('CONFLICT', 409, '备份格式不兼容')

    const rows = JSON.parse(backup.songsJson) as SongRow[]
    if (!Array.isArray(rows)) throw new AppError('CONFLICT', 409, '备份内容损坏')

    db.transaction((tx) => {
      // 取消未应用的导入预览批次（避免 DELETE FROM songs 触发 ON DELETE SET NULL 留下半残 staging）
      const openBatches = tx.select({ id: importBatches.id }).from(importBatches)
        .where(and(eq(importBatches.streamerId, streamerId), inArray(importBatches.status, ['parsed', 'previewed']))).all()
      if (openBatches.length) {
        const ids = openBatches.map(b => b.id)
        tx.delete(importStaging).where(inArray(importStaging.batchId, ids)).run()
        tx.update(importBatches).set({ status: 'cancelled' }).where(inArray(importBatches.id, ids)).run()
      }

      tx.delete(songs).where(eq(songs.streamerId, streamerId)).run()
      for (const row of rows) {
        // 显式按表字段映射（songs_json 采用固定格式，不直接 ...row 透传避免 snake/camel 混用）
        tx.insert(songs).values(fromBackupRow(row, streamerId)).run()
      }
      tx.update(streamers).set({
        dataRev: sql`${streamers.dataRev} + 1`,
        songsUpdatedAt: today(),
        updatedAt: nowIso(),
      }).where(eq(streamers.id, streamerId)).run()
      insertAuditTx(tx, { action: 'restored', actorId: actor.id, actorRole: actor.role,
        targetType: 'streamer', targetId: streamerId,
        detail: { backupId, songCount: rows.length } })
    })

    return { dataRev: getStreamer(streamerId).dataRev, songCount: rows.length,
      publishedRev: getStreamer(streamerId).publishedRev }
  })
}
```

- 原 id 插回；若 id 冲突，事务失败，返回 409，旧数据不变。
- 不自动发布。
- `songs_updated_at=今天`。
- 不恢复 config/别名/背景。

### 6.6 发布全部

```ts
async function publishAll(actor: Account, ids?: string[]) {
  return tryGlobalPublishLock(async () => {
    const list = ids?.length ? getStreamersByIds(ids) : getAllStreamersByOrder()
    const results = []
    for (const s of list) {
      try {
        const r = await publishStreamer(s.id, actor)
        results.push({ streamerId: s.id, ok: true, publishedRev: r.publishedRev })
      } catch (e) {
        results.push({ streamerId: s.id, ok: false, error: e instanceof AppError ? e.code : 'INTERNAL' })
      }
    }
    return results
  })
}
```

- 单个失败继续还是停止？v1 选择**继续**，返回 `results/failed`；已成功的保持发布。
- 顺序按 `display_order NULLS LAST, id`。
- 每个主播内部仍走 `tryStreamerLock`。
- 不重复审计？每个成功写一条 `published`；可以接受。

### 6.7 背景图上传

```ts
async function uploadBackground(streamerId, file: BunFile, actor) {
  return withStreamerLock(streamerId, async () => {
    const tmp = join(env.TMP_DIR, `bg-${crypto.randomUUID()}`)
    try {
      await saveWithLimit(file, tmp, env.MAX_IMAGE_MB * 1024 * 1024)

      const img = new Bun.Image(tmp, { maxPixels: 4096 * 4096, autoOrient: true })
      const meta = await img.metadata()
      if (!['jpeg', 'png', 'webp'].includes(meta.format)) throw new AppError('UNSUPPORTED_MEDIA_TYPE', 415, '只支持 JPEG/PNG/WebP')
      if (meta.width * meta.height > 4096 * 4096) throw new AppError('IMAGE_TOO_LARGE', 413, '图片像素超限')

      const originalHash = await sha256File(tmp)
      const active = getActiveBackground(streamerId)
      if (active?.hash === originalHash) {
        return { background: toBackgroundDto(active), dataRev: getStreamer(streamerId).dataRev, unchanged: true }
      }

      const bytes = (await Bun.file(tmp).stat()).size
      assertQuota(streamerId, bytes) // 写正式目录前先校配额，避免超限后残留孤儿文件

      const uuid = crypto.randomUUID()
      const originalExt = extFromFormat(meta.format)
      const originalPath = `streamers/${streamerId}/backgrounds/original/${uuid}.${originalExt}`
      const mobilePath = `streamers/${streamerId}/backgrounds/optimized/${originalHash}-mobile.webp`
      const desktopPath = `streamers/${streamerId}/backgrounds/optimized/${originalHash}-desktop.webp`

      await mkdir(dirname(join(env.UPLOAD_DIR, originalPath)), { recursive: true })
      await mkdir(dirname(join(env.UPLOAD_DIR, mobilePath)), { recursive: true })
      await Bun.write(join(env.UPLOAD_DIR, originalPath), Bun.file(tmp))

      await new Bun.Image(tmp, { maxPixels: 4096 * 4096, autoOrient: true })
        .resize(1080, 1080, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 45 })
        .write(join(env.UPLOAD_DIR, mobilePath))

      await new Bun.Image(tmp, { maxPixels: 4096 * 4096, autoOrient: true })
        .resize(1920, 1920, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 50 })
        .write(join(env.UPLOAD_DIR, desktopPath))

      const optimizedBytes = (await Bun.file(join(env.UPLOAD_DIR, mobilePath)).stat()).size
        + (await Bun.file(join(env.UPLOAD_DIR, desktopPath)).stat()).size

      const background = db.transaction((tx) => {
        tx.update(backgroundImages).set({ status: 'archived', replacedAt: nowIso() })
          .where(and(eq(backgroundImages.streamerId, streamerId), eq(backgroundImages.status, 'active'))).run()
        const res = tx.insert(backgroundImages).values({
          streamerId, originalPath, mobilePath, desktopPath, hash: originalHash,
          mime: meta.format, width: meta.width, height: meta.height, bytes,
          optimizedBytes, status: 'active', createdAt: nowIso(),
        }).run()
        bumpDataRev(tx, streamerId, {})
        return getBackground(Number(res.lastInsertRowid))
      })

      return { background: toBackgroundDto(background), dataRev: getStreamer(streamerId).dataRev }
    } finally {
      await rm(tmp, { force: true })
    }
  })
}
```

- 文件写入在事务外；DB 事务只切 active 记录。
- 失败时旧 active 不变，临时文件清理。
- 旧原图/优化图移到 `archive/`（可在事务成功后做；失败只留下无用 cache，后续清理）。
- `assertQuota` 统计 active + archived 的原图总量，超过 100MB 拒绝。
- 内容 hash 相同：可以返回现有 active（不重复存）；建议直接 409 `CONFLICT` 或 200 现有，v1 选 200 现有并提示「已在使用」。

### 6.8 清单与缓存

- 本地 target `write` 后，`streamers.json` 用 `no-cache`。
- 背景图 `immutable`。
- CF target 上传时保留 `_headers`（JSON no-cache，`/bg/*` immutable）。
- Nginx target 写 `Cache-Control` 配置（第 9 节）。

### 6.9 失败、重试与清理

| 场景 | 行为 |
|---|---|
| 发布文件写失败 | 删除临时目录；`published_rev` 不变；返回 500/503 |
| 发布 DB 更新失败 | 文件已上线但 DB 仍旧；下次发布重试；日志告警 |
| 备份插入失败 | 中止发布，不写文件 |
| 恢复失败 | 事务回滚；旧数据不变 |
| 导入应用失败 | 事务回滚；batch 仍 previewed，可重试 |
| 图片处理失败 | 旧 active 不变；临时文件清理 |
| 上游抓取失败 | 501/502；写 `last_error`；不影响已有数据 |
| 进程崩溃 | WAL 恢复；锁是内存态，重启后释放；发布临时目录由启动清理 |

启动清理：

- 删除 `PUBLISH_DIR/.tmp-*`、`UPLOAD_DIR/tmp/*` 超过 24h 的文件。
- 删除 `data-publish/bg/` 中不被任何已发布 config 引用、且超过 7 天的文件。
- 删除 `UPLOAD_DIR/**/optimized/` 中不被任何 `background_images` 记录引用、且超过 7 天的文件。
- 原图 `original/` 与 `archive/` 不自动删；只按配额/人工清理。
- 删除过期 `import_batches`（`expires_at < now - 1h`）及 staging。

---

## 7. 导入器详细设计

### 7.1 类型

```ts
export type ImportSourceType = 'excel' | 'starlwr' | '2some'

export interface RawSong {
  title: string
  singer?: string
  lang?: string
  genre?: string
  sc?: string | null
  paid?: string | null
  remark?: string | null
  video?: string | null
}

export interface ParsedImport {
  sourceLabel: string
  rows: RawSong[]
  configPatch?: Partial<StreamerConfig>
  warnings: string[]
}

export interface ImportAdapter {
  type: ImportSourceType
  parse(input: ParseInput): Promise<ParsedImport>
}
```

### 7.2 Excel adapter

**输入**：`ArrayBuffer` + 原始文件名。

**解析步骤**：

1. 大小 ≤ 5MB；否则 413。
2. `new ExcelJS.Workbook()`；`await workbook.xlsx.load(buffer)`。
3. 找 `歌曲列表` 工作表；不存在则回退第一张表（兼容旧模板），并记 warning。
4. 读第一行表头，trim + 去 BOM；必须包含：
   `歌名`、`歌手`、`语种`、`类型`、`付费`、`歌切`、`备注`。
   - 多余列忽略；缺列 422。
5. 逐行读（`worksheet.eachRow`），从第 2 行开始：
   - `title = cellText(row.getCell(1))`；空则跳过（不报错）。
   - `singer`：`cellText`，按 `[;；&]` 拆分、trim、去空，join `、`；空则 `'未知'`。
   - `lang`：空则 `'未知'`。
   - `genre`：原样 trim（分号/逗号/顿号/斜杠保留）。
   - `paid`：`付费` 列 trim；空为 `null`。
   - `video`：`歌切` 列 trim；空为 `null`。
   - `remark`：`备注` 列 trim；空为 `null`。
   - `sc`：Excel 不提供，`null`。
   - 行数 > 10,000 → 422。
6. `站点配置` 工作表（可选）：
   - 两列：`字段`、`填写内容`；按 label 映射。
   - 映射：
     - 歌单标题 → `title`
     - 副标题 → `subtitle`
     - 头像图片地址 → `avatar`（`!` 前缀 → `avatarManual=true`）
     - 主题色 → `theme`（`!` 前缀 → `themeForced=true`）
     - 手机端列数 → `mobileCols`（只接受 1/2）
     - 点歌口令模板 → `orderTemplate`
     - 直播间ID → `liveroomId`
     - 主播UID → **忽略**，并 warning「UID 由账号管理」
     - 背景图-移动端 / 背景图-宽屏 → **忽略**，并 warning「背景图请在后台上传」
   - 主题色做 `deriveSeed`；非法值 warning 并忽略。
7. 返回 `{ rows, configPatch, warnings }`。

**单元格取值**：

```ts
function cellText(cell: ExcelJS.Cell): string {
  const v = cell.value
  if (v == null) return ''
  if (typeof v === 'string') return v.trim()
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  if ('text' in v) return String(v.text).trim()          // 超链接
  if ('richText' in v) return v.richText.map(r => r.text).join('').trim()
  if ('result' in v) return String(v.result ?? '').trim() // 公式
  return String(v).trim()
}
```

### 7.3 Starlwr adapter

**输入**：`{ host: string, uid: string }`，来自 `import_sources.config` 或表单。

**校验**：

- `host` 必须匹配：
  - `^[a-z0-9-]+\.songlist\.cc$`
  - `^[a-z0-9-]+\.starlwr\.com$`
  - `^bot\.starlwr\.com$`
- `uid` 数字，1–20 位。
- 只接受 host，不接受完整 URL/路径/query。

**请求**：

```http
POST https://api.starlwr.com/songlist/getView
Content-Type: application/json

{ "url": "<host>", "uid": 123456 }
```

- `redirect: 'manual'`；超时 15s；响应 ≤ 20MB。
- `code` 非 0/200 → 502 `UPSTREAM_ERROR`。

**转换**（复用 `convertSonglistcc` 的规则）：

- `data.title` → config.title
- `subTitle` → subtitle
- `face` → avatar
- `backImage` / `mobileBackImage` → **忽略**（背景图不自动导入）
- `backColor` → theme（`#FFEBCD` 视为默认；做 deriveSeed）
- `command` → `orderTemplate = "${command} {title} {singer}"`
- `uid` / `roomId` → **忽略 UID**；`roomId` 可填 `configPatch.liveroomId`
- `songs[]`：
  - `name` → title
  - `singer` → singer
  - `language` → lang
  - `style` → genre
  - `pay` > 0 → paid `${pay}SC`
  - `guard` 1/2/3 → 舰长/提督/总督，拼进 paid
  - `gift` → 礼物名，拼进 paid
  - `video` → video
  - `remark` → remark
- 空 title 跳过。

**失败处理**：

- 网络/超时/5xx → 502，`import_sources.last_status='error'`。
- 上游结构变化（`data.songs` 不是数组）→ 502 `UPSTREAM_ERROR`。
- 成功 → `last_status='ok'`, `last_sync_at=now`。

### 7.4 2some adapter

**输入**：`{ slug: string }`。

**校验**：`^[a-z0-9-]{1,32}$`。

**抓取**：

```http
POST https://2some.ren/<slug>/songs
Content-Type: text/plain;charset=UTF-8
Next-Action: <import_sources.config.nextActionId>

[page,50,"<slug>"]
```

`Next-Action` 从 `import_sources.config.nextActionId` 读取（新来源默认填旧固定值 `78614605db2f148df9c8a95462058ea4345b734082`）；上游改版后管理员改配置即可，不需要改代码重新部署。缺失时报 `UPSTREAM_ERROR` 并在错误信息里提示检查来源配置。

- `page` 从 1 开始，最多 40 页；每页 50。
- 每页间隔 800ms；总超时 60s。
- 响应是 RSC 流；找以 `1:` 开头的行，`JSON.parse(line.slice(2))`；取 `items`。
- `items.length === 0` 或 `<50` 停止。
- 失败/结构变化 → 502 `UPSTREAM_ERROR`。

**映射**：

- `songName` → title
- `singers[]` join `、`；否则 `singer`
- `language` → lang
- `genre` → genre
- `sc > 0` → paid `${sc}SC`
- `guardLevel`：`captain`→舰长、`commander`→提督、`governor`→总督；拼进 paid
- `memo` 恒「无」→ 不写 remark
- 无 video
- 空 title 跳过。

### 7.5 归一化与匹配

```ts
export function normalizeTitle(title: string): string {
  return title
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
}
```

**批内重复**：

- 按 `normalizedTitle` 分组；同组多行标记 `duplicateRows`。
- 追加模式：每行可选跳过 / 仍新增；若该组命中库内同名，可沿用那条旧记录。**不能沿用同批尚未写入的行**（`reuse` 只能指向当前已存在的歌）。
- 覆盖模式：用户选择保留哪一行（`reuse` 旧记录 / `force_new` 当新歌），其余行跳过；未出现的旧歌软删。

**库内同名**：

- 一次查询取该主播全部 active 歌曲的 `(id, normalized_title, title, singer, lang, genre, sc, paid, remark, position)`。
- 按 `normalized_title` 建 Map；导入行命中即为 `matches`。
- 1:N 时全部返回，UI 让用户选「沿用哪一首」或「当作新歌」；不允许自动合并。

**匹配只用于提示**：不自动改歌名/歌手；用户决策后才写。

### 7.6 预览分组

```ts
interface PreviewGroup {
  normalizedTitle: string
  rows: Array<{
    rowNo: number
    raw: RawSong
    decision: 'pending' | 'skip' | 'add_anyway' | 'reuse' | 'force_new'
    matchedSongIds: number[]
  }>
  matches: Array<{
    songId: number
    title: string
    singer: string
    lang: string
    genre: string
    sc: string | null
    paid: string | null
    remark: string | null
    position: number
  }>
}
```

- 按 `normalizedTitle` 分组；组内按 rowNo。
- 分页：组为分页单位；`q` 过滤 `normalizedTitle`/原始 title。
- `summary`：total / new / duplicateRows / conflictGroups / warnings。
- 预览只读 staging + 当前歌曲，不改正式表。

**推荐默认值用纯函数算**：`computeImportDecisions(staged, current, mode) → Map<rowNo, { decision, matchedSongId? }>`。按 `normalizedTitle` 分组：

- 有库内同名（1:1）：首行推荐 `reuse`，其余 `pending`；
- 有库内同名（1:N，命中多首）：**全部 `pending`**（不允许自动合并到第一条，必须用户在预览里显式选择）；
- 无库内同名且有批内重复：首行按 mode 推荐 `add_anyway`（append）/ `force_new`（replace），其余 `pending`；
- 单行且无同名：按 mode `add_anyway` / `force_new`。

预览「全部按推荐」用它；应用时用户未显式决策的行也用它补齐；补齐后仍为 `pending` 的行必须让用户决策，否则 422。规则只写这一份。

### 7.7 应用算法

> 并发：`batch.status` 与 `staged` 在 `tryStreamerLock` 内重新读取/校验；两个 apply 同时到达时，第二个立即返回 `409 IMPORT_LOCKED`（若前一个已结束则返回 `409 CONFLICT`），不重复应用。

```ts
async function applyImport(batchId, decisions: Decision[] = [], syncConfig, actor) {
  // syncConfig 来自 POST /api/imports/:batchId/apply 的 body
  const batchMeta = getBatch(batchId)
  if (!batchMeta) throw new AppError('NOT_FOUND', 404, '导入批次不存在')

  return tryStreamerLock(batchMeta.streamerId, 'IMPORT_LOCKED', '该主播正在执行导入或发布操作', () => {
    const batch = getBatch(batchId) // 锁内重读，防止并发重复应用
    if (batch.status === 'applied') throw new AppError('CONFLICT', 409, '该批次已应用')
    if (isExpired(batch)) throw new AppError('IMPORT_EXPIRED', 410, '预览已过期')

    const staged = getStaging(batchId)
    const current = getActiveSongs(batch.streamerId)
    const defaultDecisions = computeImportDecisions(staged, current, batch.mode)
    const decisionMap = new Map(decisions.map(d => [d.rowNo, d]))
    for (const row of staged) {
      const d = decisionMap.get(row.rowNo) ?? defaultDecisions.get(row.rowNo)
      if (!d || d.decision === 'pending') throw new AppError('IMPORT_PENDING_DECISIONS', 422, '还有未决策的行')
    }

    const byId = new Map(current.map(s => [s.id, s]))
    const reused = new Set<number>()
    const stats = { added: 0, updated: 0, skipped: 0, deleted: 0 }
    let posSeq = 10
    let appendPos = Math.max(0, ...current.map(s => s.position)) + 10

    db.transaction((tx) => {
      for (const row of staged.sort(byRowNo)) {
        const d = decisionMap.get(row.rowNo) ?? defaultDecisions.get(row.rowNo)!
        if (d.decision === 'skip') {
          stats.skipped++
          continue
        }

        if (d.decision === 'add_anyway' || d.decision === 'force_new') {
          const raw = parseRaw(row.raw)
          const nextAppendPos = appendPos
          appendPos += 10
          tx.insert(songs).values({
            streamerId: batch.streamerId,
            position: batch.mode === 'replace' ? posSeq : nextAppendPos,
            title: raw.title,
            normalizedTitle: normalizeTitle(raw.title),
            singer: raw.singer ?? '',
            lang: raw.lang ?? '',
            genre: raw.genre ?? '',
            sc: raw.sc ?? null,
            paid: raw.paid ?? null,
            remark: raw.remark ?? null,
            video: raw.video ?? null,
            source: batch.sourceType,
            fieldProvenance: JSON.stringify(provenanceForNew(raw, batch.sourceType)),
            createdAt: nowIso(),
            updatedAt: nowIso(),
          }).run()
          stats.added++
          posSeq += 10
          continue
        }

        // reuse
        if (!d.matchedSongId || !byId.has(d.matchedSongId)) {
          throw new AppError('VALIDATION_ERROR', 422, '沿用旧记录必须指定有效歌曲')
        }
        if (reused.has(d.matchedSongId)) {
          throw new AppError('VALIDATION_ERROR', 422, '同一首歌被多行沿用，请改为新增或跳过')
        }
        reused.add(d.matchedSongId)

        const target = byId.get(d.matchedSongId)!
        const merged = mergeFields(target, parseRaw(row.raw), batch.sourceType, d.overrides ?? [])
        tx.update(songs).set({
          ...merged.values,
          position: batch.mode === 'replace' ? posSeq : target.position,
          normalizedTitle: merged.normalizedTitle,
          source: batch.sourceType,
          fieldProvenance: JSON.stringify(merged.provenance),
          deletedAt: null,
          updatedAt: nowIso(),
        }).where(eq(songs.id, target.id)).run()
        stats.updated++
        posSeq += 10
      }

      if (batch.mode === 'replace') {
        for (const song of current) {
          if (!reused.has(song.id)) {
            tx.update(songs).set({ deletedAt: nowIso(), updatedAt: nowIso() })
              .where(eq(songs.id, song.id)).run()
            stats.deleted++
          }
        }
      }

      if (syncConfig) applyConfigPatchTx(tx, batch)
      const songChanged = stats.added + stats.updated + stats.deleted > 0
      if (songChanged || syncConfig) {
        bumpDataRev(tx, batch.streamerId, { songsUpdatedAt: songChanged ? today() : undefined })
      }
      tx.update(importBatches).set({ status: 'applied', appliedAt: nowIso(), stats: JSON.stringify(stats) })
        .where(eq(importBatches.id, batchId)).run()
      tx.delete(importStaging).where(eq(importStaging.batchId, batchId)).run()

      if (batch.mode === 'replace') {
        insertAuditTx(tx, { action: 'import_replaced', actorId: actor.id, actorRole: actor.role,
          targetType: 'streamer', targetId: batch.streamerId,
          detail: { batchId, ...stats } })
      }
    })

    return { batchId, stats, dataRev: getStreamer(batch.streamerId).dataRev }
  })
}
```

注意：

- `append` 的 `reuse` 保留旧 position；`replace` 的 `reuse` 采用导入顺序。
- `replace` 中未出现的 active 歌全部软删；已软删的不重复处理。
- `add_anyway` 允许同名并存。
- 应用阶段单事务；10k 行以内可接受。
- `syncConfig` 与歌曲写入**在同一事务**（伪代码末尾的 `applyConfigPatchTx(tx, batch)`）：任一失败整体回滚，不出现「歌改了、配置没改」的半状态。网络抓取 / 文件 IO 已在事务外完成，事务内只有同步 DB 写入。

> 全量覆盖下，`skip` 表示该导入行不写入，**其命中的旧歌也会进入软删**（因为「导入集就是最终歌单」）。如果只想保留旧歌不改，应选 `reuse`。UI 必须在覆盖模式把这一点写清楚。

### 7.8 Provenance 合并

```ts
const FIELDS = ['title', 'singer', 'lang', 'genre', 'sc', 'paid', 'remark', 'video'] as const

function mergeFields(current, incoming, source, overrides) {
  const values = {}
  const provenance = JSON.parse(current.fieldProvenance || '{}')
  const incomingTag = `import:${source}`
  for (const field of FIELDS) {
    const next = incoming[field]
    if (next === undefined || next === null || next === '') continue // 导入空值不清空
    const prev = provenance[field]
    // 人工字段(manual)与跨来源字段默认受保护，只有勾选 overrides 才允许覆盖；空值或同来源可直接刷新
    const protectedField = prev === 'manual' || (prev && prev !== incomingTag)
    if (protectedField && !overrides.includes(field)) continue
    values[field] = next
    provenance[field] = incomingTag
  }
  const title = values.title ?? current.title
  return { values, provenance, normalizedTitle: normalizeTitle(title) }
}
```

规则：

- 导入空值不清空旧值。
- `manual` 字段与**跨来源**字段默认不被覆盖；用户在预览勾选 `overrides` 才覆盖。
- 同来源（或原本无值）可以直接刷新该字段。
- 新歌所有非空字段 provenance=`import:<source>`。
- 用户后台手工编辑某字段 → `manual`。

### 7.9 Config patch

- 默认不应用；只有 `syncConfig=true`。
- 允许字段：`title`、`subtitle`、`avatar`、`avatarManual`、`theme`、`themeForced`、`mobileCols`、`orderTemplate`、`liveroomId`。
- 禁止：`uid`、`aliases`、`displayOrder`、背景图。
- 校验同 `PATCH /streamers/:id`；冲突时整体回滚。
- `data_rev+1`（与歌曲变更合并只 +1 也行；实现时统一在事务末尾 +1）。
- 不自动发布。

### 7.10 Staging 清理

- 创建批次：`expires_at = now + 24h`。
- 每小时 cron：
  - `status='parsed'|'previewed'` 且 `expires_at < now` → 标 `expired`，删 staging。
  - `status='cancelled'|'expired'` 且 `created_at < now - 7d` → 删批次。
- 用户取消：立即删 staging，批次标 `cancelled`。

### 7.11 导入限制与错误

| 限制 | 值 |
|---|---|
| Excel 文件 | ≤ 5MB |
| Excel 行数 | ≤ 10,000 |
| Excel 列数 | ≤ 20 |
| 单次导入来源 | 1 个 |
| staging 有效期 | 24h |
| 同主播并发导入 | 1（锁） |
| 上游响应 | ≤ 20MB |
| 上游超时 | 15s（2some 总 60s） |

错误映射见 5.12；上游错误写 `import_sources.last_error`，UI 显示可读原因。

## 8. 后台前端

### 8.1 路由与守卫

| 路由 | 页面 | 权限 |
|---|---|---|
| `/login` | 登录（支持主播 ID / B 站 UID / `admin`） | 公开 |
| `/` | 管理员全部主播总览（普通账号自动重定向到 `/streamers/:ownId/songs`） | 登录 |
| `/streamers/:id` | 重定向至 `/streamers/:id/songs` | 本人或管理员 |
| `/streamers/:id/songs` | 歌曲表格 | 本人或管理员 |
| `/streamers/:id/settings` | 站点配置 + 背景图 + 实时预览 | 本人或管理员 |
| `/streamers/:id/import` | 导入向导 | 本人或管理员 |
| `/streamers/:id/backups` | 歌曲备份 | 本人或管理员 |
| `/admin/accounts` | 账号管理 | 管理员 |
| `/admin/audit` | 审计日志 | 管理员 |

守卫逻辑：

```text
应用启动
  → GET /api/auth/me
    ├─ 401 → /login?next=<当前路径>
    ├─ mustChangePassword → 进入默认页并弹出不可关闭的 ChangePasswordModal
    └─ ok → 渲染
路由切换
  → 需要登录且未加载 → 重新 me
  → 普通账号访问 / → 重定向 /streamers/:ownId/songs
  → /admin/* 且 role != admin → 默认首页
  → 访问 /streamers/:id/* 且 id 不在可访问列表 → 默认首页
```

- 401 统一清空 auth store 并跳登录。
- 403 显示「无权访问」空态，不跳转（避免循环）。
- `next` 只允许站内路径，防开放重定向。

### 8.2 布局

```text
AdminLayout
  ├─ AdminBanner（仅管理员：「管理员编辑中」）
  ├─ Sidebar
  │   ├─ 品牌区 + 当前主播上下文卡（管理员支持下拉快捷切换）
  │   ├─ 管理员：全部主播 + 当前主播菜单（歌曲 / 配置 / 备份） + 管理（账号 / 审计）
  │   └─ 普通用户：直接展示自己主播菜单（歌曲 / 配置 / 备份），无多主播概览入口
  ├─ Header
  │   ├─ 当前页面/主播信息
  │   ├─ DirtyBadge（有未发布改动）
  │   ├─ PublishButton
  │   ├─ ThemeToggle（浅色 / 暗黑 / 跟随系统）
  │   └─ 用户菜单（修改密码弹窗 / 退出）
  ├─ ChangePasswordModal（支持主动改密与首登不可关闭强制改密）
  └─ <RouterView>
```

- 桌面优先，≥1024px 固定侧栏；窄屏收起为抽屉。
- Header 毛玻璃吸顶；发布按钮与暗黑模式切换随时可见。
- 全站基于 Antdv-Next `theme.darkAlgorithm` + 语义化 CSS 变量适配亮色 / 暗黑 / 跟随系统模式。

### 8.3 状态与 API client

**auth store**（模块级 `reactive`，不用 Pinia）：

```ts
export const auth = reactive({
  loaded: false,
  account: null as Account | null,
  streamers: [] as StreamerSummary[],
  current: null as StreamerDetail | null,
  csrf: readCookie('songlist_csrf'),
})

export async function loadMe() { ... }
export async function login(uid, password) { ... }
export async function logout() { ... }
```

**API client**：

- 默认只启用一种 client：`@elysiajs/eden` treaty。若 admin 构建时类型性能不可接受才切到 typed `fetch` 包装，**接口契约不变**；两套不并存，页面不直接写 fetch。下面第 2 条之后的统一规则对两者都适用。
- 统一：
  - `credentials: 'include'`（同源默认带 Cookie）。
  - 写请求自动带 `X-CSRF-Token`（从 `songlist_csrf` cookie 读）。
  - 非 2xx 抛 `ApiError { code, message, details, status }`。
  - 401 → `auth.logoutLocal()` + 跳登录。
  - 403 `PASSWORD_CHANGE_REQUIRED` → 跳改密。
  - 409 → 提示「操作进行中」。
  - 422 → 把 `details` 映射到表单字段。
- 不要在每个页面手写 fetch；统一 `api.get/post/patch/delete`。

`apps/admin/vite.config.ts` 开发代理：

```ts
server: {
  port: 5173,
  proxy: {
    '/api': { target: 'http://127.0.0.1:3000', changeOrigin: false },
  },
}
```

- `changeOrigin` 影响的是代理转发时的 **Host** 头，不是 Origin 头；`false` 保留浏览器原 Host，Origin 由浏览器原样发送、代理不改写，CSRF/Origin 校验按实际收到的值做。
- 观众站开发端口用 5174（或现有 `vite --port` 配置），避免冲突。

### 8.4 页面规格

#### LoginPage

- 左右分栏 Studio 视觉 + 右上角亮/暗黑模式切换。
- 字段：账号标识（支持**主播 ID**、**B 站 UID** 或管理员 **`admin`**，不区分大小写）、密码。
- 按钮 loading；回车提交。
- 错误：账号或密码错误、账号禁用、限流。
- 成功：按角色跳转到默认首页（管理员 `/`、普通主播 `/streamers/:ownId/songs`）或合法 `next`；若 `mustChangePassword=true` 则直接弹出不可关闭的 `ChangePasswordModal`。
- 不提供「注册」「忘记密码」；显示「忘记密码请联系管理员」。

#### ChangePasswordModal

- 全局弹窗（取代原独立 `/change-password` 路由），支持首登强制改密（不可关闭，可点退出登录）与右上角主动改密（可关闭）。
- 字段：当前密码、新密码、确认新密码。
- 规则：8–128；两次一致；不能等于 UID；不能与当前相同。

#### DashboardPage

- 仅管理员工作台使用（普通账号访问 `/` 自动重定向至 `/streamers/:ownId/songs`）。
- 顶部 KPI 概览条（主播总数、总曲目数、待发布数、已同步数）+ 搜索与发布状态分段筛选 + 「新建主播」与「调整首页顺序」入口（弹窗支持上/下移全量主播排序，保存调用 `PUT /api/admin/streamers/order`，保存后提示「需重新发布全部主播」）。
- 卡片：
  - 标题、id、歌曲数。
  - 未发布 badge（`dirty`）。
  - 最近发布时间。
  - 操作：管理歌曲 / 站点配置 / 导入 / 备份 / 发布。
- 管理员卡片额外：账号 UID、账号状态。
- 空态：「还没有主播」+ 新建入口。

#### SongsPage

- 顶部工具栏：
  - 搜索框（300ms 防抖）。
  - 标签筛选（语言 / 类型 / 付费-免费）。
  - 「新增歌曲」「导入」「发布」「备份」「站点配置」。
- 表格列：
  - 序号（当前页位置，不是 DB id）。
  - 歌名、歌手、语种、类型、付费、歌切、来源、更新时间、操作。
  - 操作：编辑 / 删除（软删）/ 恢复（仅已删除）。
- 分页：服务端分页，默认 50。
- 「显示已删除」开关。
- 行内编辑或弹窗编辑；推荐弹窗（字段多）。
- 新增/编辑弹窗：
  - 字段同 `POST/PATCH songs`。
  - 保存后刷新当前页 + 更新 dirty badge。
  - 同名提示：显示「库内已有同名歌曲：xxx」，允许继续。
- 删除：Popconfirm；软删；可恢复。
- 排序模式：
  - 按钮「调整顺序」进入排序模式；表格行显示上/下移或拖拽。若当前主播歌曲超过单页上限（200），进入排序模式时前端分页拉取全部 active 歌曲后再进行调整。
  - 保存调用 `POST /songs/reorder`，传全部 active id。
  - 取消恢复原顺序。
- 阶段 1 简单导入：在阶段 3 完整导入向导上线前，「导入」按钮打开简单导入弹窗（上传 `.xlsx` + 选择追加/全量覆盖 + 覆盖时输入主播 id 确认 → 调用 `POST /api/streamers/:id/imports/excel-simple`）。
- 发布按钮：有 dirty 时高亮；点击前显示「将发布 N 首，配置有/无改动」；成功后清 dirty。
- 空态：无歌曲 → 「还没有歌曲，去导入或新增」；筛选无结果 → 「没有匹配的歌曲」+ 清除筛选。

#### SettingsPage

- 表单分区：
  1. 基本信息：标题、副标题。
  2. 头像：URL、`avatarManual` 开关；预览。
  3. 主题：颜色选择/hex 输入、`themeForced` 开关；预览色块。
  4. 点歌配置：口令模板、直播间 ID；模板占位符说明。
  5. 移动端：列数 1/2。
  6. 别名：Tag 输入；保存时后端查重。
  7. 背景图：当前预览、上传、删除；显示尺寸/大小。
- 保存按钮；未保存修改时路由离开提示（`beforeRouteLeave` 或 `onBeforeUnmount` 确认）。
- 保存成功：提示「已保存，记得发布」；dirty badge 更新。
- 背景图上传：前端先校验 5MB/类型；上传中进度；成功后刷新。
- 删除背景图：Popconfirm；提示「归档，不立即删除」。
- 不提供 UID 编辑；显示「UID 由账号管理，请联系管理员」。

#### ImportPage

Steps：

1. **选择来源**
   - Excel：上传 `.xlsx`；显示模板下载链接（`/songlist.xlsx`）。
   - 已配置来源：starlwr / 2some 下拉；提供「管理来源」弹窗（支持新增、编辑如更新 `2some` 的 `nextActionId`、删除）。
2. **选择模式**
   - 追加（默认）/ 全量覆盖。
   - 全量覆盖显示警告：「导入中未出现的旧歌会被软删」。
   - 「同时同步站点配置」开关，默认关。
   - 提交后进入预览。
3. **预览与决策**
   - 顶部统计：总数 / 新增 / 批内重复 / 库内同名 / 警告。
   - 分组列表：
     - 组标题：规范化歌名。
     - 导入行：原始字段；决策下拉（跳过 / 仍新增 / 沿用旧记录 / 当作新歌）。
     - 库内匹配：单选/下拉选择 `matchedSongId`（1:N）。
     - 「强制覆盖字段」：勾选 singer/lang/...（仅 reuse 时显示）。
   - 批量操作：全部跳过 / 全部按推荐（推荐规则：1:1 库内同名默认沿用，无同名默认新增；1:N 与批内重复第 2+ 行保持 `pending` 需手动选择）。
   - 分页（组为单位）。
   - 底部「应用」按钮：未显式决策的行按推荐值应用；仍为 `pending` 的重复行必须选择；全量覆盖二次确认（输入主播 id）。
4. **结果**
   - 显示 added/updated/skipped/deleted。
   - 提示「已写入，尚未发布」+ 「去发布」按钮。

- 预览页刷新后仍能恢复（batchId 在 URL/query）。
- 过期 410 → 提示重新上传。

#### BackupsPage

- 列表最多 2 条：时间、歌曲数、恢复按钮。
- 恢复：二次确认（输入主播 id）；成功后提示「已恢复，未发布」+ 「去发布」。
- 说明文案：「备份只在发布前生成，只包含歌曲；配置和背景图不恢复。」

#### AdminAccountsPage

- 账号表格：UID、角色、状态、绑定主播、最近登录、创建时间。
- 「新建主播」（管理员确认主播已通过其他联系方式联系过自己后才操作）：
  - 主播 id、B 站 UID、标题、初始密码（可留空自动生成）。
  - 说明「请先核对主播身份与 UID 归属；建好后把初始密码告知主播，主播首登会强制改密」。
  - 成功弹窗展示初始密码，只显示一次；复制按钮。
- 「新建管理员」：UID + 密码（可留空）。
- 操作：重置密码（弹窗展示新初始密码）、禁用/启用。
- 不能禁用自己；不能禁用最后一个管理员（后端也会校验）。

#### AdminAuditPage

- 筛选：action、时间范围。
- 表格：时间、操作者、动作、目标、详情（JSON 折叠）、IP。
- 分页。
- 只读。

#### NotFoundPage

- 404 文案 + 返回首页。

### 8.5 表单校验

- 前端只做即时体验；**后端 Zod 是最终校验**。
- 服务端 422 `details` 映射：
  - `details.field` 对应 Antdv Form item name。
  - 多字段用 `details.fields: [{field,message}]`（可选）。
- 常见规则：
  - 标题 1–100；副标题 ≤200。
  - UID 数字 1–20。
  - 密码 8–128。
  - 别名 1–32，去重（前端先提示，后端最终查重）。
  - 主题 hex。
  - 图片 5MB/JPEG/PNG/WebP。

### 8.6 错误、加载、空态

- 全局 `message.error` 显示 `ApiError.message`；`details` 不直接弹。
- 401 → 清 store + 跳登录。
- 403 `PASSWORD_CHANGE_REQUIRED` → 跳改密。
- 409 → 「操作进行中，请稍后重试」。
- 429 → 「操作太频繁，请稍后再试」。
- 网络错误 → 「网络异常，请重试」+ 重试按钮。
- 列表/详情加载：Skeleton/Spin；保存按钮 loading 防重复提交。
- 空态组件统一 `EmptyState`（图标、标题、描述、可选按钮）。

### 8.7 管理员提示

- `auth.account.role === 'admin'` 时：
  - 顶部 `AdminBanner`：「管理员编辑中：你正在查看/修改 <主播> 的数据」。
  - 破坏性操作必须输入主播 id：全量覆盖、恢复备份、删除主播（v1 无）、发布全部。
  - 普通编辑不额外确认，但保存按钮文案可显示「以管理员身份保存」。
- 普通账号不显示任何管理员入口。

### 8.8 Antdv-Next 组件映射

| 场景 | 组件 |
|---|---|
| 布局 | `Layout`, `Layout.Sider`, `Layout.Header`, `Layout.Content` |
| 登录/表单 | `Form`, `Form.Item`, `Input`, `Input.Password`, `Button` |
| 表格 | `Table`, `Pagination`, `Tag`, `Space` |
| 编辑弹窗 | `Modal`, `Form` |
| 删除确认 | `Popconfirm` / `Modal.confirm` |
| 导入向导 | `Steps`, `Upload.Dragger`, `Radio.Group`, `Checkbox`, `Select`, `Alert` |
| 提示 | `message`, `notification` |
| 加载 | `Spin`, `Skeleton` |
| 空态 | `Empty` |
| 主题 | `ConfigProvider` + `theme` token |
| 颜色 | `ColorPicker`（如版本可用，否则 Input + 预览） |

- 不引入第二套组件库；图标用 `@antdv-next/icons`。
- 表格分页用服务端模式（`pagination.total` + `onChange`）。

参考 `fkzlzx-next` 的接入方式（已在真实后台项目验证）：

```ts
// uno.config.ts
import { presetAntd } from '@antdv-next/unocss'
// presets: [..., presetAntd()]

// vite.config.ts
import { AntdvNextResolver } from '@antdv-next/auto-import-resolver'
// Components({ resolvers: [AntdvNextResolver(), ...] })

// tsconfig.json
// "types": ["antdv-next/global", ...]
```

需要装的包：

- `apps/admin`：`antdv-next`、`@antdv-next/icons`（dependencies）；`unocss`、`unplugin-vue-components`、`@antdv-next/unocss`、`@antdv-next/auto-import-resolver`（devDependencies）。
- `apps/api`：devDependencies 加 `@types/bun`，`tsconfig.json` 配置 `"types": ["bun"]`；且各子包 `tsconfig.json` 不设过窄的 `rootDir`，避免通过 `paths` 导入 `packages/shared` 时报错。`apps/api/src/app.ts` 需导出 `export type App = typeof app` 供 Eden treaty 推导类型。

### 8.9 主题与设计 token

- 后台和观众站共享 Ant Design token 语义：主色 `#1677FF`、文字 `#1F1F1F/#595959`、边框 `#D9D9D9`。
- `ConfigProvider` 设置 `theme.token.colorPrimary`；后续可按主播主题色做后台换肤（v1 不做，保持中性）。
- 后台默认亮色；暗色可后续加，不影响功能。
- 不要复制观众站的 UnoCSS token；后台用 Antdv 的 token 体系。

### 8.10 可访问性

- 所有输入有 label；按钮有可读文案或 `aria-label`。
- 表格操作按钮用文字或 tooltip，不只图标。
- 键盘可完成登录、表单提交、弹窗关闭。
- 颜色对比符合 AA；错误不只靠颜色，配文字。
- 上传/导入的进度和错误可被屏幕阅读器读到（`aria-live` 可选）。

---

## 9. 运行、构建与部署

### 9.1 本地

已在 2.4 给出。补充：

```bash
# 生成迁移
bun run db:generate

# 执行迁移
bun run db:migrate

# 创建管理员（示例）
bun --filter @songlist/api create-admin --uid 123456 --password 'strong-password'

# 启动
bun run dev:api
bun run dev:admin

# 测试
bun test
bun run typecheck

# 本地发布（不依赖服务器）
bun run publish:local
```

`publish:local` 只生成 `data-publish/`；不会上传任何地方。

### 9.2 构建

- 观众站：`bun run build:web`（阶段 1 之后；现有 `npm run build` 暂时保留）。
- 后台：`bun run build:admin` → `apps/admin/dist/`。
- API：Bun 直接跑 TS，不需要构建；可选 `bun build --compile` 生成单文件，但 v1 不用。
- 服务器上**不跑前端构建**；本地构建后 rsync `dist`。

### 9.3 生产 systemd

```ini
# /etc/systemd/system/songlist-api.service
[Unit]
Description=songlist api
After=network.target

[Service]
Type=simple
User=songlist
Group=songlist
WorkingDirectory=/opt/songlist
EnvironmentFile=/etc/songlist/api.env
ExecStart=/usr/local/bin/bun run /opt/songlist/apps/api/src/index.ts
Restart=always
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/songlist
LimitNOFILE=65535

[Install]
WantedBy=multi-user.target
```

- `/etc/songlist/api.env` 权限 600，属主 root:songlist。
- `DATABASE_PATH=/var/lib/songlist/app.db`；`UPLOAD_DIR=/var/lib/songlist/uploads`；`PUBLISH_DIR=/var/lib/songlist/publish`（若 Nginx target）；`TMP_DIR=/var/lib/songlist/tmp`；`BACKUP_DIR=/var/backups/songlist/daily`。
- 日志走 journald；`journalctl -u songlist-api`。

### 9.4 Nginx（后台子域）

```nginx
server {
  listen 443 ssl http2;
  server_name admin.example.com;

  ssl_certificate     /etc/letsencrypt/live/admin.example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/admin.example.com/privkey.pem;

  root /var/www/songlist-admin;
  index index.html;

  client_max_body_size 6m;

  # 若走 CF 橙云：只信任 CF IP 段
  # set_real_ip_from ...;
  # real_ip_header CF-Connecting-IP;

  add_header X-Content-Type-Options nosniff always;
  add_header Referrer-Policy strict-origin-when-cross-origin always;
  add_header X-Frame-Options DENY always;
  # CSP 按 Antdv CSS-in-JS 需要 inline style
  add_header Content-Security-Policy "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'" always;

  location /api/ {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }

  location /assets/ {
    expires 1y;
    add_header Cache-Control "public, immutable";
    try_files $uri =404;
  }

  location / {
    try_files $uri $uri/ /index.html;
    add_header Cache-Control "no-cache";
  }
}
```

- `admin dist` 上传到 `/var/www/songlist-admin`；`index.html` 不缓存，hash 资源长缓存。
- 若后台和观众站同域不同路径，必须避开主播 id 冲突；**推荐独立子域**。

### 9.5 Nginx（观众站，方案 A）

```nginx
server {
  listen 443 ssl http2;
  server_name www.example.com;

  root /var/www/songlist-current;   # 指向 releases/<ts> 的软链
  index index.html;

  # 数据 JSON：协商缓存；缺失必须 404，不能回 SPA
  location /streamers/ {
    try_files $uri =404;
    add_header Cache-Control "public, max-age=0, must-revalidate";
    add_header Access-Control-Allow-Origin "*";
  }

  location = /streamers.json {
    try_files $uri =404;
    add_header Cache-Control "public, max-age=0, must-revalidate";
    add_header Access-Control-Allow-Origin "*";
  }

  # 背景图：内容哈希，长缓存
  location /bg/ {
    try_files $uri =404;
    expires 1y;
    add_header Cache-Control "public, immutable";
  }

  location /assets/ {
    expires 1y;
    add_header Cache-Control "public, immutable";
    try_files $uri =404;
  }

  location / {
    try_files $uri $uri/ /index.html;
    add_header Cache-Control "no-cache";
  }
}
```

- `NginxTarget` 每次写**完整发布根快照**（所有已发布主播）到 `releases/<ts>/`，软链 `/var/www/songlist-current` 原子切换；单主播发布也不能只写该主播目录。
- 旧 release 保留最近 2 个；失败可切回。
- `bg` 与 JSON 同源；`PUBLIC_BASE_URL=''`。

### 9.6 CF 数据 Worker（方案 B）

- 观众站 Worker 不动。
- 数据 Worker `vupsong-config-data`（`data.vupsong.com`）新增 `/bg/`。
- 发布器 `CfWorkerTarget`：
  - 组装临时发布目录（同 4.1）。
  - 写 `_headers`：

    ```text
    /*
      Access-Control-Allow-Origin: *
      Cache-Control: public, max-age=0, must-revalidate
    /bg/*
      Access-Control-Allow-Origin: *
      Cache-Control: public, max-age=31536000, immutable
    ```

  - 用 scoped CF API token 调 Workers 资产上传/部署；或本地 `wrangler deploy`。
  - 资产清单必须包含**全部已发布产物**；一次部署整包原子生效，不要逐文件覆盖线上。
- Token 只授该 Worker 的 Workers Scripts:Edit；放 systemd env；可轮换。
- 后台/API 在 HK；admin 子域；不碰观众站 DNS。

### 9.7 备份与恢复

**业务备份（用户回滚）**

- `song_backups` 每个主播 2 条，发布前自动生成；后台「备份」页恢复。

**灾备（运维）**

每日 cron：

```bash
#!/usr/bin/env bash
set -euo pipefail
set -a
source /etc/songlist/api.env
set +a

STAMP=$(date +%Y%m%d-%H%M%S)
cd /opt/songlist
mkdir -p /var/backups/songlist/daily /var/backups/songlist/monthly

# 推荐：Bun 脚本内部用 VACUUM INTO，避免依赖 sqlite3 CLI
/usr/local/bin/bun run apps/api/src/cli/backup.ts

# 如服务器有 sqlite3 CLI，也可以直接：
# sqlite3 /var/lib/songlist/app.db "VACUUM INTO '/var/backups/songlist/daily/app-$STAMP.db'"

rsync -a --delete /var/lib/songlist/uploads/ backup@aliyun:/backup/songlist/uploads/
rsync -a /var/backups/songlist/ backup@aliyun:/backup/songlist/db/
# 每日备份保留 7 天；每月 1 号复制一份到 monthly/ 长期保留
find /var/backups/songlist/daily -name 'app-*.db' -mtime +7 -delete
```

恢复步骤：

1. 停 API。
2. 恢复 `app.db` + `uploads/`。
3. 起 API，`/api/health` 检查。
4. 抽查 2 个主播页面 + 发布一次到临时目录。
5. 记录恢复演练结果。

### 9.8 监控与安全清单

- uptime：观众站、`/api/health`、`data.vupsong.com/streamers.json`。
- 告警：磁盘 >80%、备份失败、API 5xx、登录失败突增。
- **不在后台实现服务器/数据库状态查看页**（1C1G 性能顾虑，暂缓）；不要新增 `/api/admin/status`、`StatusPage.vue` 或对应菜单。需要排查时登录服务器看 journald / SQLite 状态。
- 日志：journald + Nginx；保留 30 天；不记录密码/Token。
- SSH：仅密钥、禁 root 登录；fail2ban；防火墙 22/80/443。
- 依赖：每月 `bun update` + 测试；Elysia 锁 1.4.x；Antdv-Next 按 semver 更新，更新后跑 admin 构建。
- 安全头：HSTS、nosniff、Referrer-Policy、CSP、X-Frame-Options。
- 上传：magic bytes、5MB、4096×4096、拒绝 SVG、重编码去 EXIF。
- 抓取：域名白名单、`redirect: 'manual'`、超时、响应大小限制。
- 备份文件权限 600；密钥不入备份；每季度恢复演练。

## 10. 测试与验收

### 10.1 测试分层

| 层 | 工具 | 覆盖 |
|---|---|---|
| 单元 | `bun:test` | normalize、id、投影、hash、provenance、密码规则、错误映射 |
| API 集成 | `bun:test` + `app.handle()` | 鉴权、IDOR、CRUD、导入、发布、备份、上传 |
| 契约 | `bun:test` | 22 主播 golden parity、JSON 字段、manifest |
| 安全 | `bun:test` | CSRF、Origin、限流、上传、SSRF、越权 |
| 手工 | 浏览器 | 后台页面、发布后观众页、图片/导入体验 |

测试基础设施要求：

- `apps/api/src/app.ts` 导出 `createApp(deps)`，`index.ts` 只负责启动；测试可注入临时 DB、临时目录、假 target。
- 每个测试用独立 `:memory:` 或临时文件 DB；跑 migrations；结束后关闭。
- 不依赖真实 `data-local`（gitignored）；用 `test/fixtures/`。
- 真实 22 主播 parity 用 `DATA_LOCAL_DIR` 环境变量，CI 没有就跳过并打印提示。

### 10.2 单元测试清单

- `normalizeTitle`：全半角、大小写、连续空格、零宽字符、空串。
- `normalizeId` / 校验：合法/非法、大小写、中文、超长、保留段。
- `projectSong`：空值省略、`sc='0'`、字段顺序无关。
- `buildPublishedConfig`：uid/liveUrl/bg/aliases/默认字段省略。
- `stableStringify` + `sha256`：同数据不同键顺序 hash 一致。
- `mergeFields`：manual 保护、跨来源保护、同来源刷新、空值不清空、overrides。
- 决策计算纯函数 `computeImportDecisions(staged, current, mode)`：append/replace、1:1 首条推荐、1:N 全部 pending、批内重复（首条推荐、其余 pending）；`applyImport` 在锁内调用它，规则只写一份（预览与应用共用）。
- 密码规则：长度、等于 UID、常见弱密码。
- 错误映射：`AppError` → HTTP 状态/code。

### 10.3 API 集成测试矩阵

| 用例 | 断言 |
|---|---|
| 登录成功 | 200；Set-Cookie 有 session + csrf；`/me` 可访问 |
| 登录失败 | 401；审计 `login_failed` |
| 禁用账号 | 403；不能建会话 |
| 首登未改密 | 除 me/password/logout 外 403 `PASSWORD_CHANGE_REQUIRED` |
| 改密 | 204；其他会话失效；审计 |
| 普通用户访问他人主播 | 403/404（所有资源接口） |
| 管理员访问他人主播 | 200；可写 |
| 歌曲 CRUD | 新增/改/软删/恢复；`data_rev` 每次 +1 |
| 排序 | 必须覆盖全部 active；位置 10/20... |
| 同名提示 | 创建成功 + warnings |
| 导入 Excel | 预览统计正确；应用后歌曲正确；不自动发布 |
| 导入覆盖 | 未出现旧歌软删；二次确认参数校验 |
| 导入 pending | 补推荐后仍为 pending 的行 → 422 |
| 导入过期 | 410 |
| 备份列表 | 最多 2 条；发布两次后仍是 2 条 |
| 备份去重 | 连续发布无变化不新增；恢复后直接发布不淘汰历史 |
| 恢复 | 歌曲回到快照；`published_rev` 不变；不自动发布；审计 |
| 发布 | 文件生成；`published_rev=data_rev`；manifest 只含已发布 |
| 空歌单发布 | 422；文件不变 |
| 发布全部 | 部分失败 207；成功的主播已发布 |
| 背景上传 | 生成 2 个 webp；旧 active archived；配额 |
| 图片超限 | 413/422；旧 active 不变 |
| 发布清单不泄漏 | A 有未发布标题，发布 B 后 manifest 里 A 仍是旧标题 |
| 删除背景 | active archived；`data_rev+1`；无审计 |
| 管理员建主播 | 账号+主播事务；初始密码只返回一次 |
| 禁用最后一个管理员 | 409 |
| 审计查询 | 只有 6 类；分页/筛选 |
| 健康检查 | 200；DB ok |

### 10.4 Golden parity（关键）

目标：证明「数据库 → 发布」与现有 `data-local` 输出一致。

```bash
# PowerShell（Windows 本地）
$env:DATA_LOCAL_DIR = './data-local/streamers'; bun run test:parity

# bash（Linux/macOS）
DATA_LOCAL_DIR=./data-local/streamers bun run test:parity
```

流程：

1. 临时 DB + migrations。
2. 对每个主播：
   - 读 `config.json` / `songs.json`。
   - 建账号（uid 用 config.uid，密码随机）→ 建 streamer → 导入 config/songs（直接写 DB，不走 Excel）。**这里只在临时测试 DB 自动建账号；真实迁移绝不自动建，见 11.3 / 2.6。**
   - 发布到临时目录。
3. 比较：
   - `streamers/<id>/config.json`：已知字段逐一比较；忽略 `songsUpdatedAt`、`bg` 的域名/哈希差异。
   - `songs.json`：数组长度、顺序、每个字段；`sc` number/string 视为相等；空串/缺省按语义归一。
   - `streamers.json`：id 顺序、title、uid、aliases。
4. 22 个全过才算通过。

比较函数必须单独写测试，避免「比较器把 bug 吃掉」。

### 10.5 安全测试

- 未登录访问所有非公开接口 → 401。
- 普通账号对他人主播的：GET/PATCH/DELETE/reorder/import/backup/publish/background → 403/404。
- 写请求缺 CSRF → 403；Origin 不匹配 → 403。
- 登录连续失败 → 429/延迟；不泄露 UID 是否存在。
- 上传 SVG、伪造 MIME、超大像素、超大文件 → 拒绝。
- 抓取 host 不在白名单 / 重定向到外域 → 拒绝。
- 发布/导入并发 → 409，不产生半状态。
- 密码哈希不是明文；日志不含密码/Token。
- 错误响应不含堆栈/绝对路径。

### 10.6 性能目标（开发机，参考）

| 操作 | 目标 |
|---|---|
| 歌曲列表（1,500 首，50/页） | < 100ms |
| 单主播发布（1,500 首） | < 2s |
| 发布全部（22 主播） | < 20s |
| Excel 导入预览（1,500 行） | < 3s |
| 导入应用（1,500 行） | < 2s |
| 5MB 图片处理 | < 2s |
| API 常驻内存 | < 300MB |

不达标先查 N+1、全表 JSON 解析、图片并发；不要先上缓存。

### 10.7 阶段验收清单

**阶段 1（MVP）**

- [ ] `bun install && bun run db:migrate` 成功。
- [ ] 管理员能登录、建主播、首登改密。
- [ ] 歌曲增删改、软删恢复、排序、搜索。
- [ ] Excel 简单导入（追加/覆盖）可用。
- [ ] 发布生成 `data-publish/`，观众站能读。
- [ ] 未发布 badge 正确。
- [ ] 发布前备份、恢复、再发布闭环。
- [ ] 空歌单发布被阻止。
- [ ] golden parity（至少 example + 1 个真实主播）通过。
- [ ] 普通账号不能访问他人主播。

**阶段 2（迁移）**

- [ ] 22 个主播账号/歌曲/配置/别名/order 导入。
- [ ] 背景图本地/外链迁移并转码。
- [ ] 22 个 golden parity 全过。
- [ ] 旧数据源/旧站保留，可回退。
- [ ] 备份/恢复演练通过。

**阶段 3（导入向导）**

- [ ] Excel / starlwr / 2some 三来源。
- [ ] 预览分组、1:N、逐字段覆盖、批量决策。
- [ ] 全量覆盖二次确认 + 审计。
- [ ] provenance 规则生效。
- [ ] 导入不自动发布。
- [ ] 导入失败回滚，旧数据不变。

**阶段 4（上线）**

- [ ] API/后台部署；systemd/Nginx 正常。
- [ ] 备份 cron + 监控告警。
- [ ] 安全头/SSH/防火墙/fail2ban。
- [ ] 恢复演练。
- [ ] 宿主方案（CF / 香港）实测并记录。

### 10.8 手工验收

1. 手机/桌面打开观众页，搜索、筛选、复制口令正常。
2. 后台登录 → 改一首歌 → 发布 → 刷新观众页看到变化。
3. 改标题/主题/背景 → 发布 → 观众页生效。
4. 全量覆盖导入 → 预览 → 应用 → 不发布时观众页不变 → 发布后变化。
5. 发布两次 → 备份页有 2 条 → 恢复上一版 → 不发布时观众页不变 → 发布后回到旧歌单。
6. 上传 5MB 内的 JPG/PNG/WebP → 生成两版 → 发布后背景生效。
7. 管理员进入他人主播 → 顶部提示 → 修改（普通写**不**产生审计）→ 发布 → 审计出现 `published`。
8. 禁用账号 → 该账号无法登录；页面仍可访问。

---

## 11. 实施任务拆解

> 任务 ID 可直接作为 commit/issue 标题前缀。每个任务完成后按 0.3 的 DoD 验收。

### 11.1 阶段 0：准备（3–5 天）

| ID | 任务 | 产出 | 完成标准 |
|---|---|---|---|
| P0-0 | 建立开发分支 | 独立开发分支（如 `feat/backend`） | 从当前干净主分支切出，`git branch --show-current` 非 `main`/`master`；避免影响现有代码与触发 CF Git 自动构建 |
| P0-1 | 仓库骨架 | `bunfig.toml`、根 `package.json` workspaces、`tsconfig.base.json`、`.env.example`、`apps/api`/`apps/admin`/`packages/shared` 空包 | `bun install` 成功；`bun run typecheck` 通过 |
| P0-2 | Antdv-Next 集成验证 | 一个 Table + Form + Upload 页面，接入 `presetAntd()` + `AntdvNextResolver()` | `bun run dev:admin` 可渲染；记录 Bun/Vite 配置；组件库本身已在 `fkzlzx-next` 验证 |
| P0-3 | Bun.Image spike | 读一张 JPG，输出 mobile/desktop WebP，读 `metadata()` | 目标环境可行；记录是否需回退 sharp |
| P0-4 | Elysia + Zod + Eden spike | 一个 `/hello` + Zod body + admin 调用 | 类型能通；记录 Eden 是否可用 |
| P0-5 | LocalDirTarget spike | 生成一个最小发布目录 | `data-publish/` 结构正确；JSON 可解析 |
| P0-6 | 契约文档 | `docs/data-contract.md`（从主文档第 4 节展开） | 字段/空值/派生规则完整 |

阶段 0 不改 `apps/web`，不引入生产业务代码。

### 11.2 阶段 1：MVP（3–5 周）

| ID | 任务 | 主要文件 | 完成标准 |
|---|---|---|---|
| P1-1 | DB 层 | `db/client.ts`、`db/schema.ts`、`drizzle/`、`db/migrate.ts` | 全部表/索引/PRAGMA；迁移可跑 |
| P1-2 | 错误/响应/插件 | `lib/errors.ts`、`plugins/{error,request-id,auth,csrf}.ts` | 统一错误码；请求 ID；Cookie 解析 |
| P1-3 | 鉴权 | `modules/auth/*`、`lib/password.ts`、`lib/cookies.ts` | 登录/登出/me/改密；限流；审计失败 |
| P1-4 | 账号引导 | `db/seed.ts`、`cli/create-admin.ts` | 首个管理员可创建；重复创建拒绝 |
| P1-5 | 主播 | `modules/streamers/*`、`streamer_aliases` | 列表/详情/PATCH/别名；`data_rev` |
| P1-6 | 歌曲 | `modules/songs/*` | 列表/搜索/标签/增删改/软删恢复/排序 |
| P1-7 | 备份 | `modules/backups/*`、`lib/hash.ts` | 发布前快照、2 条、hash 去重、恢复 |
| P1-8 | 发布 | `modules/publish/*`、`publish/targets/local.ts` | 投影、manifest、原子写、空歌单保护 |
| P1-9 | 未发布状态 | `streamers.data_rev/published_rev` | 列表/详情/badge 正确 |
| P1-10 | 图片 | `modules/images/*` | 上传、Bun.Image、active/archived、配额 |
| P1-11 | 后台骨架 | `apps/admin` 登录/布局/路由守卫 | 登录、改密、dirty、管理员提示 |
| P1-12 | 歌曲页 | `SongsPage` + `SongEditorModal` | 搜索/筛选/分页/编辑/删除/排序 |
| P1-13 | 设置页 | `SettingsPage` + `BackgroundUploader` | 配置保存、别名、背景上传 |
| P1-14 | 备份页 | `BackupsPage` | 列表/恢复/不自动发布 |
| P1-15 | 发布按钮 | `PublishButton` + dirty store | 发布/刷新/错误提示 |
| P1-16 | 契约测试 | `test/parity.test.ts` + fixtures | example + 1 真实主播通过 |
| P1-17 | 安全测试 | `test/security.test.ts` | IDOR/CSRF/Origin 全过 |
| P1-18 | Excel 简单导入（临时） | `POST .../imports/excel-simple` + `SongsPage` 导入弹窗 | ExcelJS 解析后按追加/覆盖直写，覆盖需确认，不走 staging；阶段 3 上线后移除 |
| P1-19 | 管理员接口 | `modules/admin/*`、`modules/audit/service.ts` | 账号列表、新建主播（账号+主播同事务）、新建管理员、重置密码/禁用/改 UID、首页排序、审计分页 |
| P1-20 | 工作台与管理页 | `DashboardPage`、`admin/AccountsPage`、`admin/AuditPage` | 主播列表卡片、首页顺序弹窗、新建主播/管理员与初始密码弹窗、审计日志查询 |

**阶段 1 完成标志**：单主播「登录 → 改歌 / 简单导入 → 发布 → 恢复 → 再发布」闭环；更新现有 `vite.config.ts` 本地数据中间件同时代理 `data-publish/`（含 `/bg/*`），观众站读 `data-publish/` 正常。

### 11.3 阶段 2：迁移（1–2 周）

| ID | 任务 | 产出 | 完成标准 |
|---|---|---|---|
| P2-1 | 迁移脚本 | `scripts/migrate-local.ts --prepare` / `--apply` | prepare 产出候选清单（id/uid/title/歌曲数）供核对；apply 只写入管理员已建好的 streamer，`accounts.uid` 与 `config.uid` 不一致就中止；不自动建真实账号 |
| P2-2 | 背景图迁移 | 下载外链、复制 `/bg`、转码、归档 | 22 个主播背景可用 |
| P2-3 | 账号开通与告知 | 管理员按 2.6 流程在后台「新建主播」 | 身份与 UID 已核对；初始密码由管理员线下告知主播 |
| P2-4 | 22 主播 parity | 全量 golden test | 全部通过 |
| P2-5 | 回退演练 | 旧数据源保留 | 可切回旧数据源 |
| P2-6 | 文档更新 | `AGENTS.md`/README/deploy | 不再写「无后端」 |

### 11.4 阶段 3：导入向导（2–3 周）

| ID | 任务 | 产出 | 完成标准 |
|---|---|---|---|
| P3-1 | 导入类型/归一化 | `importers/types.ts`、`normalize.ts` | 单元测试通过 |
| P3-2 | Excel adapter | `importers/excel.ts` | 表头/行/配置解析；错误行提示 |
| P3-3 | staging/预览 | `modules/imports/*` | 分组、1:N、统计、分页 |
| P3-4 | 应用算法 | `modules/imports/apply.ts` | append/replace、provenance、事务 |
| P3-5 | starlwr adapter | `importers/starlwr.ts` + 来源 CRUD | 白名单/超时/映射 |
| P3-6 | 2some adapter | `importers/twosome.ts` | 分页/映射/错误；`nextActionId` 从来源配置读取 |
| P3-7 | 导入 UI | `ImportPage` + 预览组件 | 来源→模式→预览→应用 |
| P3-8 | 导出 Excel | `export.xlsx` + ExcelJS | 与模板一致 |
| P3-9 | 导入测试 | `test/imports.test.ts` | 覆盖/追加/1:N/过期/回滚 |

### 11.5 阶段 4：上线（1–2 周）

| ID | 任务 | 产出 | 完成标准 |
|---|---|---|---|
| P4-1 | 服务器初始化 | Bun、用户、目录、防火墙 | API 可启动 |
| P4-2 | 后台部署 | systemd + Nginx admin 子域 | HTTPS 登录成功 |
| P4-3 | 宿主决策 | 实测 CF / 香港延迟 | 记录并实现对应 target |
| P4-4 | CF target（若选 B） | `publish/targets/cf.ts` | JSON + bg 上传成功 |
| P4-5 | Nginx target（若选 A） | `publish/targets/nginx.ts` + 软链 | 原子切换/回滚 |
| P4-6 | 备份定时 | `cli/backup.ts` + crontab 或 Bun 内置 `Bun.cron()`（二选一） | 每日备份/保留/告警 |
| P4-7 | 监控 | uptime + 磁盘/备份告警 | 故障有通知 |
| P4-8 | 安全加固 | SSH/防火墙/fail2ban/头/CSP | 检查清单全过 |
| P4-9 | 恢复演练 | 临时实例 | 数据/图片/发布完整 |

### 11.6 依赖与顺序

```text
P0-0 → P0-1 → P0-2/P0-3/P0-4/P0-5 → P0-6
P1-1 → P1-2 → P1-3 → P1-4 → P1-19
P1-1 → P1-5 → P1-6 → P1-7 → P1-8 → P1-9
P1-6/P1-8 → P1-10
P1-6 → P1-18
P1-3/P1-5/P1-6/P1-19 → P1-11 → P1-12/P1-13/P1-14/P1-15/P1-20
P1-8 → P1-16
P1-3/P1-5/P1-6/P1-8/P1-19 → P1-17
P1-16/P1-17/P1-18/P1-20 → P2
P2 → P3
P2/P3 → P4
```

- 阶段 2 内部顺序：P2-1 `--prepare` → P2-3 管理员建号 → P2-1 `--apply` → P2-2 / P2-4 / P2-5。
- P1-5/P1-6 可以并行；P1-7 依赖 P1-6；P1-8 依赖 P1-5/6/7。
- 后台页面可以在 API 接口稳定后并行开发。
- 阶段 3 的 starlwr/2some 可以在阶段 2 期间并行做 adapter 单元测试。

### 11.7 每个任务的交付格式

每个任务提交时说明：

1. 改了什么（文件列表）。
2. 为什么（对应本文/主文档哪一节）。
3. 怎么验证（命令/测试名）。
4. 已知限制 / 后续 TODO。

不要只提交代码不写验证方式。

---

## 12. AI 工作约定

### 12.1 开工前先读

1. **检查 Git 分支**：确认当前不在 `main`/`master` 等默认部署分支；若尚未建分支，先执行 `git switch -c feat/backend`（或按任务建对应分支），再动代码。
2. 主文档 `BACKEND-REDESIGN.md` 第 0 / 3 / 4 / 5 / 6 / 11 节。
3. 本文第 1 / 2 / 3 节。
4. 本次任务对应的章节（API/导入/发布/前端/测试）。
5. 现有代码的相邻实现（不要凭空造风格）。

### 12.2 不可违反的决策

- 所有后台开发在独立 Git 分支进行；阶段 2 全量 parity 通过并确认上线前，不直接向主部署分支提交或合并。
- 观众侧不接 API/数据库；`apps/web` 阶段 1 不动。
- 每个主播必须有账号；`streamers.account_id NOT NULL`；建号只走「主播联系 → 管理员核对 → 管理界面新建主播 → 告知初始密码」，`create-admin` CLI 和迁移脚本都不建真实主播账号。
- 不做后台服务器/数据库状态页，也不新增 `/api/admin/status`；1C1G 性能优先。
- Bun 用 `linker = "hoisted"` + `[install.cache] dir = "./.bun-cache"`；下载缓存不得落在磁盘级全局目录。最低 `bun >= 1.3.14`。
- 发布 JSON v1 不改现有字段；只允许新增且前端可忽略。
- 发布前只备份歌曲表行；每主播 2 份；不备份 config/别名/背景图。
- 恢复只改数据，不自动发布。
- 审计只记 6 类；不记普通写/管理员进入视图/删背景图。
- 管理员直接可写；不做 read-only override。
- 不做 `song_catalog`、配置版本、releases 表。
- 不用 `xlsx@0.18.5`；用 ExcelJS。
- 不用 sharp；用 Bun.Image（除非 spike 证明不可用并更新文档）。
- 主播 id 小写 ASCII；中文只做别名。
- 登录用 UID + 密码；不建邮箱/自助注册。

如果任务要求违反以上任一条，**先停下来问**，不要自行改设计。

### 12.3 编码规则

- TypeScript strict；不用 `any`。
- 路由薄，service 厚；SQL 集中在 service/repository。
- 普通写操作走 `withStreamerLock`，发布/导入走非阻塞 `tryStreamerLock`（冲突返回 409），发布全部走 `tryGlobalPublishLock`。
- 事务里不 `await`；网络/图片/文件在事务外。
- 所有输入 Zod 校验；所有输出经过 DTO/投影。
- 错误用 `AppError` + 错误码；不返回堆栈。
- 时间 UTC ISO；日期用 `today()`（Asia/Shanghai）。
- 中文注释解释「为什么」；提交信息中文。
- 不引入新依赖，除非：
  - 现有依赖无法完成；
  - 体积/安全可接受；
  - 在任务说明里写了理由。

### 12.4 测试与交付

- 每个 service 至少有单元测试；每个路由至少有 1 个集成测试。
- 涉及权限的改动必须加 IDOR 测试。
- 涉及发布的改动必须跑 parity。
- 提交前：
  ```bash
  bun run typecheck
  bun test
  bun run test:parity   # 有 data-local 时
  ```
- 不把 `data/`、`data-publish/`、`.env`、真实主播数据提交到仓库。

### 12.5 禁止事项

- 不要在 `main`/`master` 默认分支上直接编码或提交（未切分支前先切出开发分支）。
- 不要把数据库行直接 `SELECT *` 后返回给前端/发布。
- 不要在日志里打印密码、Cookie、CSRF、完整上传文件。
- 不要把 `PUBLIC_BASE_URL`、域名、CF token 写死在代码里。
- 不要用前端隐藏代替后端权限。
- 不要删除 `data-local`/旧发布脚本；迁移完成前保留回退。
- 不要在阶段 1 实现 CF/Nginx target。
- 不要在阶段 1 实现导入 staging/1:N/2some（阶段 3 再做）。
- 不要为了「以后可能用到」加抽象；按任务做最小实现。

### 12.6 何时更新文档

以下情况必须更新本文或主文档：

- API 请求/响应字段变化。
- 表结构/索引/错误码变化。
- 发布产物字段/顺序变化。
- 导入决策/provenance 规则变化。
- 任务范围/阶段调整。

更新时同步改「修订记录」和目录。

### 12.7 卡住时怎么办

- 先查本文对应章节和主文档决策。
- 仍然冲突：在任务里写清楚「冲突点 + 两个选项 + 推荐」，等确认。
- 不要用「先写一个临时方案」绕过安全/数据一致性要求。
- 不要为了通过测试改测试预期；先确认需求。

---

## 附录 A：接口速查

```text
POST   /api/auth/login
POST   /api/auth/logout
GET    /api/auth/me
POST   /api/auth/password

GET    /api/streamers
GET    /api/streamers/:id
PATCH  /api/streamers/:id
GET    /api/streamers/:id/tags
GET    /api/streamers/:id/export.xlsx

GET    /api/streamers/:id/songs
POST   /api/streamers/:id/songs
PATCH  /api/streamers/:id/songs/:songId
DELETE /api/streamers/:id/songs/:songId
POST   /api/streamers/:id/songs/:songId/restore
POST   /api/streamers/:id/songs/reorder

GET    /api/streamers/:id/sources
POST   /api/streamers/:id/sources
PATCH  /api/streamers/:id/sources/:sourceId
DELETE /api/streamers/:id/sources/:sourceId

GET    /api/streamers/:id/imports
POST   /api/streamers/:id/imports/excel-simple   # 阶段 1 临时直写版，阶段 3 后下线
POST   /api/streamers/:id/imports/excel
POST   /api/streamers/:id/imports/source
GET    /api/imports/:batchId
POST   /api/imports/:batchId/apply
DELETE /api/imports/:batchId

GET    /api/streamers/:id/backups
POST   /api/streamers/:id/backups/:backupId/restore

POST   /api/streamers/:id/publish
POST   /api/publish

POST   /api/streamers/:id/backgrounds
DELETE /api/streamers/:id/backgrounds

GET    /api/admin/accounts
POST   /api/admin/accounts
POST   /api/admin/streamers
PATCH  /api/admin/accounts/:id
PUT    /api/admin/streamers/order
GET    /api/admin/audit

GET    /api/health
```

## 附录 B：DB 表速查

```text
accounts
streamers
songs
song_backups
sessions
audit_logs
streamer_aliases
import_sources
import_batches
import_staging
background_images
```

## 附录 C：发布目录速查

```text
data-publish/
  streamers.json
  streamers/<id>/config.json
  streamers/<id>/songs.json
  bg/<id>/<hash>-mobile.webp
  bg/<id>/<hash>-desktop.webp
```

## 附录 D：本地数据迁移映射

| 旧 | 新 |
|---|---|
| `data-local/streamers/<id>/config.json` | `accounts.uid` + `streamers.*` + `streamer_aliases` + active `background_images` |
| `data-local/streamers/<id>/songs.json` | `songs` 行（position 按数组序 10,20...） |
| `config.bg.mobile/desktop` | 下载/复制 → `background_images` → 发布时 `bg/<id>/` |
| `config.aliases` | `streamer_aliases` |
| `order.json` | `streamers.display_order` |
| `config.songsUpdatedAt` | `streamers.songs_updated_at` |
| `config.uid` | `accounts.uid`（管理员按 2.6 建号；迁移 `--apply` 时校验两者一致，否则中止） |
| `config.userProfileUrl/liveUrl` | 发布时派生，不入库 |
| `public/streamers/example` | 不迁入 DB，保留示例 |
| `data-local/song-database.json` | 不使用 |




