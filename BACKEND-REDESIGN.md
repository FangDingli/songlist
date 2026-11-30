# 后台改造详细设计（v2）

> 状态：规划稿，尚未开始编码。本文是后续开发的直接依据。
> 2026-11-25 重构：把 11-24 / 11-25 两轮讨论的结论写回本文，覆盖旧版中已被否定的方案。
> 适用范围：把当前的纯静态歌单站改造为「观众侧静态 + 管理侧前后端分离」的系统。
>
> 阅读顺序：先看第 0 节，再看第 3 / 4 / 5 节，最后按第 11 节开工。
>
> 详细实现规格（完整 DDL、接口请求/响应、算法、后台页面、部署、测试、任务拆解）见 [BACKEND-IMPLEMENTATION.md](BACKEND-IMPLEMENTATION.md)。
>
> 目录：0 结论 · 1 背景 · 2 架构 · 3 数据模型 · 4 发布契约 · 5 发布/回滚 · 6 鉴权 · 7 导入 · 8 后台/API · 9 图片 · 10 部署 · 11 迁移 · 12 对应关系 · 13 风险 · 14 修订

---

## 0. 一页结论

### 0.1 目标

让主播自己登录后台，管理自己的歌单与网页配置；管理员统一分发账号、管理全部主播。
**观众侧继续只读静态 JSON，不接数据库、不做前端鉴权。**

一句话原则：**数据库化的是「管理」，不是「展示」。**

### 0.2 已定决策（本次讨论后）

| # | 决策 | 结论 |
|---|---|---|
| 1 | 观众侧是否迁香港 | **后置**。先开发后台；服务器买了、测完速度再决定。发布器不写死部署目标 |
| 2 | 业务备份 | **只在发布前备份歌曲**，每个主播保留最近 2 份；不备份 config、别名、背景图 |
| 3 | 备份内容 | 存 `songs` 表行（含 id / position / source / provenance），不是发布 JSON |
| 4 | 回滚语义 | 恢复只改数据库，**不自动发布**；发布仍是唯一提交点 |
| 5 | 发布回滚与导入回滚 | **不分开**。二者都通过「恢复发布前的歌曲快照」实现 |
| 6 | 发布产物契约 | **v1 不改现有 JSON 结构**；DB 内部字段通过投影层隔离 |
| 7 | 账号 | 每个主播必须有账号；`streamers.account_id NOT NULL`；建号流程是「主播联系管理员 → 管理员核对身份与 UID → 管理界面输入主播 id/标题/UID 开通 → 告知主播」，无自助注册 |
| 8 | 管理员权限 | **方案 A**：管理员直接可写任意主播；UI 顶部提示；破坏性操作二次确认；不做 override 状态 |
| 9 | 审计 | 只记 6 类关键/安全事件；不记普通写操作、不记管理员进入他人视图、不记删背景图 |
| 10 | Excel 解析 | 用 **ExcelJS** 替换 `xlsx@0.18.5`（后者有已知高危漏洞且 npm 无修复版） |
| 11 | 图片处理 | 用 **Bun.Image**（内置、无原生依赖）；限制 5MB / 4096×4096；串行 + 配额 |
| 12 | 主播 id | 统一小写 ASCII slug；中文只做别名；查询时显式 lowercase，**保持大小写不敏感** |
| 13 | 跨主播补全 | **v1 不做 `song_catalog`**；`data-local/song-database.json` 是旧数据，不使用 |
| 14 | 仓库结构 | 最终是 Bun workspace；**`apps/web` 的搬迁后置**，后台稳定后再动 |
| 15 | 发布目标 | 先写本地输出目录；CF / 香港 Nginx 只是后续适配层，不影响表结构和 API |

### 0.3 明确不做

- 观众侧不请求 API，不接数据库，不加登录。
- 不做自助注册；账号由管理员建。
- 不做 `song_catalog` / 跨主播语种补全（v1）。
- 不做配置版本历史；配置改错只能手动改回。
- 不做「发布版本快照表」；线上发布状态用 `data_rev / published_rev` 表达。
- 不做全量写审计；只记第 6.5 节的 6 类事件。
- **暂不做后台内的服务器 / 数据库状态查看页**（1C1G 性能顾虑）。保留公开 `/api/health` 与外部 uptime 监控；排查时登录服务器看日志，不把指标接进后台。
- 不引入 Redis、消息队列、Docker/K8s、独立对象存储。
- 不在服务器上跑 `npm run build`（1G 内存容易 OOM）。

### 0.4 开发顺序（详见第 11 节）

0. **开工前建分支**：从当前主分支切出独立开发分支（如 `feat/backend`），隔离后续改造，避免污染现有静态站或误触发 Cloudflare Git 自动构建；上线验证通过前不合回主分支。
1. 阶段 0：技术 spike + 把本文的默认决策落成任务清单。
2. 阶段 1：**纵向切片 MVP**——登录 → 改歌 → 发布 → 恢复，单主播跑通。
3. 阶段 2：迁移现有 22 个主播数据，发布产物与现在逐字段对齐。
4. 阶段 3：导入向导（staging / 1:N / provenance）+ 导入源。
5. 阶段 4：服务器上线、宿主决策、备份与外部 uptime 监控（不做服务器/数据库状态页）。
6. 阶段 5：开放给主播使用。

---

## 1. 背景与约束

### 1.1 现状

- 观众站是纯前端静态站，部署在 Cloudflare（Worker 静态资产 + SPA 回退）。
- 数据以 `data-local/streamers/<id>/{config,songs}.json` 为暂存，由作者手动跑转换脚本和 `scripts/publish.mjs` 发布到独立数据源 `data.vupsong.com`。
- 主播无法自助更新，所有更新都要经作者中转。
- 当前本地数据：22 个主播、14,968 首歌；单主播最大 1,543 首；`songs.json` 合计约 1.69MB。
- 背景图：8 个主播配置了背景，其中 4 个在仓库内 `/bg/<id>/`，4 个外链（starlwr / songlist.cc / hdslb）。
- 中文别名：当前 1 个（`bing` → `鸡蛋饼`）。
- 容量假设：当前 22 个主播 / 14,968 首；按 100 个主播 / 10 万首设计。SQLite + 索引足够，不需要 MySQL。

### 1.2 目标

1. 主播登录后台，管理自己的歌曲、站点配置、背景图。
2. 管理员分发账号，能进入任意主播的管理视图。
3. 数据变更后手动点「发布」，发布产物仍是观众侧直接可用的静态 JSON。
4. 发布前自动保存歌曲快照，允许恢复最近 2 次发布点。
5. 导入 Excel / songlist.cc / 2some 歌单，带预览和冲突决策。
6. 后台可用、可备份、可恢复；1C1G 服务器能跑。

### 1.3 硬约束

| 约束 | 结论 |
|---|---|
| 不想备案 | 终态可以是香港服务器；观众侧也可继续留在 Cloudflare，视后续实测 |
| 域名在 Cloudflare 购买 | 域名与部署解耦；DNS 可留在 CF |
| 发布凭证是作者自己的 | 凭证只留在后端环境变量，主播永远接触不到 |
| 用户是纯小白 | 不要求主播装环境、提 PR、懂命令行 |
| 后台和数据库不放有到期日的机器 | 香港 EPYC 做主站；阿里云只做异地备份目标 |
| 观众侧访问质量 | 静态 JSON 直出，不因后台故障而白屏 |
| 开发阶段没有服务器 | 全部本地可跑；SQLite 文件 + 本地发布目录即可 |

服务器配置（买了之后）：

- 主站：HostYun 香港 EPYC，1C / 1G / 500M 带宽 / 500G 月流量。
- 备份：阿里云 2C2G / 3Mbps，2027-02-23 到期，可 99/年续至 2028-02；只收备份，不放主库。

### 1.4 账号前提与建号流程

本项目**没有自助注册**。实际流程固定为：

1. 主播通过其他联系方式（微信 / QQ 等）找到管理员，说明要开通歌单管理。
2. 管理员核对主播身份与 B 站 UID 是否匹配。
3. 管理员在后台「新建主播」界面输入主播 id、标题、UID（初始密码可留空自动生成），系统在一个事务里建账号 + 空歌单主播（歌曲为空）。
4. 管理员把账号和初始密码告知主播；主播首登强制改密。
5. 歌曲、配置、背景图由主播自己登录后台填写；迁移期由管理员按第 11 节导入旧数据。

由此推出：

- 每个主播**必须**有账号，数据库仍以 B 站 UID 作为唯一账号标识，不需要单独维护用户名字段；登录时兼容输入**主播 ID**（不区分大小写，反查对应账号）、**B 站 UID**，管理员还支持输入 **`admin`** 快捷登录。
- `create-admin` CLI 只用于引导第一个管理员 / 灾后恢复，**不是日常建主播账号的入口**。
- 账号只禁用、不硬删（避免发布时丢失 UID、审计断链）。

---

## 2. 总体架构

### 2.1 写入侧 / 读取侧

```text
┌──────────────────── 写入侧（管理） ────────────────────┐
│ 主播浏览器 → 后台 SPA（apps/admin）                    │
│                 ↓ HTTPS                                │
│  Elysia API（apps/api）←→ SQLite（唯一真相源）        │
│                 ↓ 手动点击「发布」                      │
│  发布器：DB → config.json / songs.json / 清单 / 背景图 │
└────────────────────────┬───────────────────────────────┘
                         ↓ 写入发布目录 / 上传
┌──────────────────── 读取侧（展示） ────────────────────┐
│ 静态托管（CF 或 Nginx）→ 观众站（apps/web，保持现状） │
│  观众搜索/筛选/复制口令，全程不请求 API                │
└────────────────────────────────────────────────────────┘
```

关键点：

- **写入侧和读取侧逻辑隔离**。观众侧只读静态文件；即使 API 挂了，已经发布出去的歌单照常可访问。
- 数据库是唯一真相源，但**发布仍是显式动作**。
- `data-local/` 不再是真相源，只是迁移期工作副本；迁移完成后以数据库为准。
- 发布器先写**本地输出目录**，再由部署脚本上传到 CF 或复制到香港 Nginx。这样在服务器没买之前也能开发和验证。

### 2.2 宿主决策后置

观众侧最终放哪里，等后台开发得差不多、服务器买了、实测速度后再定：

| 方案 | 观众站 | 数据/图片 | 后台/API | 适用 |
|---|---|---|---|---|
| B（当前默认） | 继续 Cloudflare | CF 数据 Worker | 香港 1C1G | 不动 DNS、风险最低；后台挂了观众不受影响 |
| A | 香港 Nginx | 香港 Nginx | 香港 1C1G | 想彻底去 CF、或实测香港更快 |

**开发阶段不实现任何 Nginx/CF 专属逻辑**，发布器只负责生成一套目录：

```text
data-publish/
  streamers.json
  streamers/<id>/config.json
  streamers/<id>/songs.json
  bg/<id>/<hash>-mobile.webp
  bg/<id>/<hash>-desktop.webp
```

部署时再决定这套目录是：

- 上传到 CF 数据 Worker（`wrangler deploy` 或 CF API），或
- 复制到香港 Nginx 的 release 目录并切软链。

### 2.3 仓库结构

最终态：

```text
songlist-multi/
  bunfig.toml
  bun.lock
  apps/
    web/                    # 现有观众站，最终迁入；阶段 1 之前可以不动
    admin/                  # 后台 SPA，vue-router + Antdv-Next
    api/                    # Elysia + Drizzle + bun:sqlite
  packages/
    shared/                 # normalize / 类型 / songTags / theme seed 等纯函数
  scripts/                  # 现有转换脚本，逐步改成 adapter 或一次性迁移工具
  data-local/               # 迁移期工作副本（gitignored）
  data-publish/             # 发布输出（gitignored）
  docs/
  BACKEND-REDESIGN.md
```

**过渡策略**：阶段 1 先建 `apps/api`、`apps/admin`、`packages/shared`，`apps/web` 暂时留在仓库根目录不动。等后台稳定后，再把现有 `src/`、`public/`、`index.html`、`vite.config.ts` 迁入 `apps/web/`。原因是当前 `vite.config.ts` 和 `src/utils/theme.ts` 都跨目录引用 `scripts/lib/*`，大搬迁会同时打断开发服务器和数据链路；没必要在第一天做。

包管理：

- Bun workspaces；`bunfig.toml` 显式设 `linker = "hoisted"`，得到 npm 风格的**扁平真实 `node_modules` 目录**，而不是新 workspace 默认的 isolated linker（`node_modules/.bun/` 中心 store + 顶层符号链接）。后者是项目内的，本来也可接受，但扁平结构对工具和编辑器最透明。
- Bun 另有一层**磁盘级全局下载缓存** `~/.bun/install/cache`（Windows 为 `%USERPROFILE%\.bun\install\cache`），这才是与 pnpm 全局 store 同类、你不喜欢的部分。在 `bunfig.toml` 追加 `[install.cache] dir = "./.bun-cache"`，把它重定向到**项目内**；本机 Bun 1.3.14 已实测生效。`.bun-cache/` 加进 `.gitignore`。
- 需要「某个 workspace 自带一份真实依赖副本」时再用 `installConfig.hoistingLimits = "workspaces"`；当前不需要。
- 删除 `package-lock.json` 的时机放在 `apps/web` 搬迁时；在 CF Git 构建还开着的阶段，保留 `package-lock.json` 更稳。
- 所有 `bun install` 从仓库根目录执行（相对缓存路径按 cwd 解析），服务器部署用 `bun install --frozen-lockfile`。

### 2.4 技术选型

| 类别 | 选型 | 说明 |
|---|---|---|
| 运行时 / 包管理 | **Bun** | 包管理、运行、测试、脚本一体化；`bun.lock` |
| Web 框架 | **Elysia 1.4.x** | Bun 原生；Standard Schema；Eden treaty 端到端类型 |
| 数据库 | **bun:sqlite** | 内置驱动，无原生模块编译；事务、WAL、prepared statement |
| ORM / 迁移 | **Drizzle**（`drizzle-orm/bun-sqlite`） | schema 定义 + `drizzle-kit` 迁移 |
| 参数校验 | **Zod** | Elysia 1.4 支持 Standard Schema，可直接传给 `body/query/params` |
| API 客户端 | `@elysiajs/eden` | 后台直接继承 API 类型，不手写接口类型 |
| 后台组件库 | **Antdv-Next**（当前 1.8.2） | 与现有 antdv-next 设计 token 同源；已在真实后台项目 `fkzlzx-next`（Vue 3.5 + Vite 8 + UnoCSS）中实战使用 |
| Excel | **ExcelJS** | 替代有 CVE 的 `xlsx@0.18.5`；支持流式读取 |
| 图片 | **Bun.Image** | 内置 Sharp 风格 API；无原生依赖；`maxPixels` / `autoOrient`；off-thread |
| 密码 | `Bun.password`（argon2id） | 内置，不必引入原生 bcrypt |
| 反向代理 / TLS | Nginx 或 Caddy + certbot / CF | 上线阶段再定 |
| 进程管理 | systemd | 单实例，`Restart=always` |

Antdv-Next 已在 `fkzlzx-next` 中实战使用（Vue 3.5 + Vite 8 + UnoCSS），组件库选型不再作为风险项，按普通依赖管理。

版本下限与风险：

- **Bun 最低 1.3.14**：本机已验证该版本同时提供 `Bun.Image` 与 `Bun.cron()`；生产建议锁 1.4.x（当前最新 1.4.5），`bun >= 1.3.14` 写进环境要求。
- Elysia 1.4.32 是当前版本，v2 已进 beta；锁 1.4.x，不追 v2。
- ExcelJS 内存占用高于 SheetJS，必须配合行数/大小上限和流式读取。
- Bun.Image 的 webp/jpeg 输出在目标 Linux/Bun 版本上仍要先用真实图片验证一次；不行再回退 sharp（子进程 + 并发 1）。

明确不需要：`better-sqlite3`、Redis、消息队列、Docker/K8s、独立对象存储。

---

## 3. 数据模型

> 完整 DDL、索引、事务与查询模式见 [BACKEND-IMPLEMENTATION.md](BACKEND-IMPLEMENTATION.md) 第 3 节；本文只保留表级摘要。

### 3.1 ER 概览

```mermaid
erDiagram
  accounts ||--o| streamers : "owns"
  accounts ||--o{ sessions : "has"
  accounts ||--o{ audit_logs : "acts"
  streamers ||--o{ songs : "has"
  streamers ||--o{ song_backups : "has"
  streamers ||--o{ import_sources : "has"
  streamers ||--o{ import_batches : "has"
  streamers ||--o{ background_images : "has"
  streamers ||--o{ streamer_aliases : "has"
  import_batches ||--o{ import_staging : "contains"
```

### 3.2 表结构

#### `accounts`

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | INTEGER PK | |
| `uid` | TEXT UNIQUE NOT NULL | B 站 UID，登录标识；建号前人工核对 |
| `role` | TEXT NOT NULL | `user` / `admin`，CHECK |
| `password_hash` | TEXT NOT NULL | argon2id |
| `must_change_password` | INTEGER NOT NULL DEFAULT 1 | 首次登录强制改密 |
| `status` | TEXT NOT NULL DEFAULT 'active' | `active` / `disabled`，CHECK |
| `last_login_at` | TEXT | 最近登录，管理员列表展示 |
| `created_at` / `updated_at` | TEXT | ISO 8601 UTC |

规则：

- 一个账号最多拥有一个主播（`streamers.account_id UNIQUE`）。
- 管理员账号可以没有主播。
- 账号只禁用、不硬删。禁用后不能登录，但已发布页面不受影响。
- 不做邮箱、不做自助找回；忘记密码由管理员重置。

#### `streamers`

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | TEXT PK | URL 路径段；**小写 ASCII slug**，见 3.4 |
| `account_id` | INTEGER UNIQUE NOT NULL | 归属账号；FK `accounts(id)` `ON DELETE RESTRICT` |
| `display_order` | INTEGER NULL | 首页入驻顺序，取代 `order.json`；NULL 排最后，再按 id |
| `title` / `subtitle` | TEXT | 网页配置 |
| `avatar` | TEXT | 静态头像兜底 |
| `avatar_manual` | INTEGER NOT NULL DEFAULT 0 | 对应 `avatarManual` |
| `mobile_cols` | INTEGER NOT NULL DEFAULT 1 | 1 / 2，CHECK |
| `order_template` | TEXT | 点歌口令模板 |
| `liveroom_id` | TEXT | 直播间 id；`liveUrl` 发布时派生 |
| `favicon` | TEXT | |
| `theme` | TEXT | 主题种子色（已做过适合性调整） |
| `theme_forced` | INTEGER NOT NULL DEFAULT 0 | 对应 `themeForced` |
| `songs_updated_at` | TEXT | 数据更新日期 `YYYY-MM-DD`，只随歌曲内容变化 |
| `data_rev` | INTEGER NOT NULL DEFAULT 0 | 任何影响发布产物的变更都 +1 |
| `published_rev` | INTEGER NOT NULL DEFAULT 0 | 成功发布时对齐到 `data_rev`；0 = 从未发布 |
| `published_config_json` | TEXT NULL | 上次成功发布的 config 快照，用于生成 `streamers.json` |
| `last_published_at` | TEXT NULL | |
| `created_at` / `updated_at` | TEXT | |

说明：

- **不存 `uid`、不存 `userProfileUrl`、不存 `liveUrl`、不存 `bg`**。这些发布时派生：
  - `uid` ← `accounts.uid`
  - `userProfileUrl` ← `https://space.bilibili.com/<uid>`（观众侧当前未使用，但为兼容现有 JSON 仍发布）
  - `liveUrl` ← `https://live.bilibili.com/<liveroom_id>`
  - `bg` ← `background_images` 中 `status='active'` 的那条
- `published_config_json` 只服务于「未发布改动不能泄漏到首页清单」：发布 A 主播时，`streamers.json` 里其他主播必须用它们上次发布的 config，而不是数据库里的最新 config。**它不是给用户回滚用的配置备份，不提供恢复入口。**
- `data_rev` 在以下情况 +1：歌曲增删改/排序、站点配置修改、别名修改、背景图切换、首页顺序调整（顺序是全局变更，见 3.5）。
- v1 不提供「下线」功能：已发布的页面只能通过手动删除发布文件下线；后续需要时再加 `status`。

#### `songs`

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | INTEGER PK | 数据库主键，与前台编号解耦 |
| `streamer_id` | TEXT NOT NULL | FK `streamers(id)` `ON DELETE RESTRICT` |
| `position` | INTEGER NOT NULL | 歌单内顺序；允许重复，查询按 `position, id` |
| `title` | TEXT NOT NULL | 原始歌名 |
| `normalized_title` | TEXT NOT NULL | 归一化歌名，去重键 |
| `singer` / `lang` / `genre` | TEXT | 原样保留分隔符字符串 |
| `sc` / `paid` / `remark` / `video` | TEXT | 与现有 JSON 字段一致 |
| `source` | TEXT NOT NULL DEFAULT 'manual' | `manual` / `excel` / `starlwr` / `2some` |
| `field_provenance` | TEXT (JSON) | 每字段来源：`manual` / `import:<source>` |
| `deleted_at` | TEXT NULL | 软删标记 |
| `created_at` / `updated_at` | TEXT | |

索引：

```sql
CREATE INDEX idx_songs_streamer_pos
  ON songs(streamer_id, position, id) WHERE deleted_at IS NULL;

CREATE INDEX idx_songs_streamer_title
  ON songs(streamer_id, normalized_title) WHERE deleted_at IS NULL;
```

不做 `(streamer_id, normalized_title)` 唯一约束：同名不同歌允许并存，是否合并由用户在导入预览里决定。

#### `song_backups`（业务回滚，只存歌曲）

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | INTEGER PK | |
| `streamer_id` | TEXT NOT NULL | FK |
| `created_at` | TEXT NOT NULL | |
| `songs_json` | TEXT NOT NULL | `songs` 表行数组（含内部字段） |
| `hash` | TEXT NOT NULL | 规范化 JSON 的 SHA-256，用于去重 |
| `song_count` | INTEGER NOT NULL | 展示用 |

索引：`CREATE INDEX idx_song_backups_streamer ON song_backups(streamer_id, created_at DESC);`

规则：

- **只在发布前创建**；每个主播保留最近 2 条。
- 与最近一条 hash 相同则跳过，避免连续点发布把上一版挤掉。
- 只存歌曲，不存 config、别名、背景图。
- 恢复只改数据库，不自动发布；恢复后 `data_rev + 1`，`songs_updated_at = 今天`。

#### `sessions`

| 字段 | 类型 | 说明 |
|---|---|---|
| `token_hash` | TEXT PK | SHA-256(随机 32 字节令牌) |
| `account_id` | INTEGER NOT NULL | FK `accounts(id)` `ON DELETE CASCADE` |
| `csrf_token` | TEXT NOT NULL | 随会话生成的 24 字节随机 CSRF 令牌，与会话绑定 |
| `expires_at` | TEXT NOT NULL | ISO 时间 |
| `created_at` | TEXT NOT NULL | |
| `last_seen_at` | TEXT NULL | |
| `ip` / `user_agent` | TEXT NULL | 可选，便于排查 |
| `revoked_at` | TEXT NULL | 主动登出/改密时置位 |

索引：`CREATE INDEX idx_sessions_expires ON sessions(expires_at);`

#### `audit_logs`

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | INTEGER PK | |
| `actor_id` | INTEGER NULL | 操作账号；系统任务可为 NULL |
| `actor_role` | TEXT | `user` / `admin` / `system` |
| `action` | TEXT NOT NULL | 见 6.5，CHECK 或应用层枚举 |
| `target_type` | TEXT | `account` / `streamer` / `song` / `backup` / `publish` |
| `target_id` | TEXT | |
| `detail` | TEXT (JSON) | 变更摘要、错误信息等 |
| `ip` | TEXT NULL | |
| `created_at` | TEXT NOT NULL | |

索引：`CREATE INDEX idx_audit_created ON audit_logs(created_at DESC);`

#### `streamer_aliases`

| 字段 | 类型 | 说明 |
|---|---|---|
| `alias_norm` | TEXT PK | NFKC + trim + lowercase 后的别名 |
| `alias_display` | TEXT NOT NULL | 展示/发布用原文 |
| `streamer_id` | TEXT NOT NULL | FK |

- 全局唯一：一个别名只能属于一个主播。
- 发布时按 `alias_display` 写入 `config.aliases`。
- 匹配规则与前端 `App.vue` 的 `a.trim().toLowerCase() === id.toLowerCase()` 保持一致；应用层显式规范化，不依赖 SQLite `COLLATE NOCASE`。

#### `import_sources`

| 字段 | 说明 |
|---|---|
| `id` / `streamer_id` | |
| `type` | `starlwr` / `2some`（Excel 不需要保存来源） |
| `label` | 主播自定义名称 |
| `config` (JSON) | `{ host, uid }` 或 `{ slug, nextActionId }`，不含任何凭证 |
| `last_sync_at` / `last_status` / `last_error` | 上次同步结果 |
| `enabled` | |

约束：`UNIQUE(streamer_id, type)`。`songlist.cc` 与 `starlwr` 共用 `api.starlwr.com/songlist/getView`，是**同一个 adapter 的两种地址形态**，UI 上合并成一个「songlist.cc / starlwr」来源，不拆两个类型。

#### `import_batches` / `import_staging`

`import_batches`：

| 字段 | 说明 |
|---|---|
| `id` / `streamer_id` | |
| `source_type` / `source_id` | 来源类型与配置 id |
| `mode` | `append` / `replace` |
| `operator_id` | 操作账号 |
| `status` | `parsed` / `previewed` / `applied` / `cancelled` / `expired` |
| `stats` (JSON) | 新增 / 更新 / 跳过 / 删除 / 冲突组数 |
| `config_patch` (JSON) | 解析出的配置补丁，供预览页刷新恢复与 `syncConfig` 应用 |
| `warnings` (JSON) | 解析阶段告警信息 |
| `created_at` / `applied_at` / `expires_at` | |

**不再有** `backup_ref` / `rolled_back`：回滚统一走 `song_backups`，不单独维护导入批次回滚。

`import_staging`：

| 字段 | 说明 |
|---|---|
| `batch_id` / `row_no` | 批次与原始行号 |
| `raw` (JSON) | 解析出的原始字段 |
| `normalized_title` | 去重键 |
| `decision` | `pending` / `skip` / `add_anyway` / `reuse` / `force_new` |
| `matched_song_id` | 命中的库内歌曲 id（单选场景） |
| `matched_song_ids` | 1:N 时的全部命中 id（JSON 数组） |
| `overrides` | 用户勾选强制覆盖的字段名数组（JSON） |
| `suggestions` (JSON) | 可选，v1 只放规则建议 |

未应用的 staging 按 `created_at` 清理（24 小时），索引 `(batch_id, row_no)`。

#### `background_images`

| 字段 | 说明 |
|---|---|
| `id` / `streamer_id` | |
| `original_path` | 原图私有路径，Nginx 不暴露 |
| `mobile_path` / `desktop_path` | 优化图私有缓存路径，如 `streamers/<id>/backgrounds/optimized/<hash>-mobile.webp` |
| `hash` | 内容哈希，发布时用于生成 `bg/<id>/<hash>-*.webp` |
| `mime` / `width` / `height` / `bytes` | 原图信息 |
| `optimized_bytes` | 两张优化图总大小（可选） |
| `status` | `active` / `archived` |
| `created_at` / `replaced_at` | |

约束：每个主播最多一条 `status='active'`（部分唯一索引）。替换时旧记录标 `archived`，文件移入 `archive/`，不立即删除。

### 3.3 SQLite 配置

每个连接：

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
PRAGMA synchronous = NORMAL;
```

- 单进程单写者；写操作统一经过 service 层，避免并发写冲突。
- 迁移用 `drizzle-kit generate` 生成 SQL，提交到仓库；服务器上 `bun run db:migrate`。
- 备份用 `VACUUM INTO`，不要直接 `cp` WAL 模式的 db 文件。

### 3.4 主播 id 与别名规范

**id 只允许小写 ASCII slug**：

- 正则：`^[a-z0-9][a-z0-9-]{0,31}$`。
- 不允许中文、大写、下划线、空格、路径分隔符。
- 写入时 `normalizeId()`：NFKC → trim → lowercase → 校验；查询时同样 lowercase。
- 保留段（后续若后台放路径下）：`api`、`admin`、`assets`、`bg`、`streamers`、`songlist.xlsx`、`favicon.ico`。后台建议放 `admin.` 子域，从根上避开。
- 中文路径只做别名，例如 `/鸡蛋饼` → 命中 `aliases` → 真实 id `bing`；URL 保持别名不变。

**大小写不敏感**：现有 `getStreamerId()` 会 `toLowerCase()`，所以 `/ABC` 和 `/abc` 等价。新系统保持该行为：数据库存小写，API/发布器查询前 lowercase，不依赖 SQLite 的 `COLLATE NOCASE`（只对 ASCII 有效）。

### 3.5 发布版本标记

- `data_rev`：任何影响发布产物的变更 +1（歌曲、配置、别名、背景图）。首页顺序是全局变更，保存时由 service 给所有主播批量 +1（或等价的全局 dirty 标记），发布全部后对齐。
- `published_rev`：成功发布时设为发布开始时的 `data_rev` 快照。
- `未发布 = data_rev != published_rev`；后台在主播列表、顶栏、发布按钮三处显示。
- 调整首页顺序属于全局变更：保存后提示「需重新发布全部主播」，发布全部时按 `display_order, id` 生成清单。
- 不建 `releases` 表：线上回滚通过「恢复歌曲快照 + 重新发布」完成；发布事件写审计日志。

---

## 4. 发布产物契约（v1 冻结）

### 4.1 三个产物

```text
<发布根>/
  streamers.json                       # [{ id, config }]，首页入驻 + 别名反查
  streamers/<id>/config.json           # 单个主播的 StreamerMeta
  streamers/<id>/songs.json            # Song[]
  bg/<id>/<hash>-mobile.webp
  bg/<id>/<hash>-desktop.webp
```

`config.json` 字段（与当前前端 `StreamerMeta` 一致）：

```json
{
  "title": "某某的歌单",
  "subtitle": "点击卡片复制点歌口令",
  "avatar": "https://...",
  "avatarManual": false,
  "mobileCols": 1,
  "bg": { "mobile": "/bg/xxx/abc-mobile.webp", "desktop": "/bg/xxx/abc-desktop.webp" },
  "orderTemplate": "点歌 {title} {singer}",
  "uid": "123456",
  "userProfileUrl": "https://space.bilibili.com/123456",
  "liveroomId": "7890",
  "liveUrl": "https://live.bilibili.com/7890",
  "favicon": "https://...",
  "theme": "#1677FF",
  "themeForced": false,
  "aliases": ["鸡蛋饼"],
  "songsUpdatedAt": "2026-11-25"
}
```

`songs.json` 字段：

```json
[
  {
    "title": "歌名",
    "singer": "歌手",
    "lang": "国语",
    "genre": "流行",
    "sc": "30",
    "paid": "30SC",
    "remark": "备注",
    "video": "BV1xx"
  }
]
```

规则：

- `title` / `singer` / `lang` / `genre` 始终输出字符串；空值由导入 adapter 决定（Excel 会把空歌手/语种写成「未知」），发布器不再改写。
- `sc` / `paid` / `remark` / `video` 为空时**省略字段**（与现有数据一致）；`sc` 统一按字符串输出，前端用 `Number()` 判断。
- 可选字段为空时省略；`mobileCols` 等默认值字段可以省略，前端有 fallback。
- `theme` 存已做适合性调整的种子色；`themeForced` 为 true 时保留原色标记。
- 数组顺序 = `position, id`；只输出 `deleted_at IS NULL` 的行。
- 不输出 `id` / `position` / `normalized_title` / `source` / `field_provenance` / 时间戳。

### 4.2 投影规则

数据库行 → 发布 JSON 必须经过一层显式投影，不能直接 `SELECT *` 倒出去：

1. 过滤软删。
2. 按 `position, id` 排序。
3. 只保留前端认识的字段。
4. 派生字段：
   - `uid` ← `accounts.uid`
   - `userProfileUrl` ← `https://space.bilibili.com/<uid>`
   - `liveUrl` ← `https://live.bilibili.com/<liveroom_id>`
   - `bg` ← active `background_images`
   - `aliases` ← `streamer_aliases`
5. 空值省略规则与 4.1 一致。
6. `streamers.json` 使用 `published_config_json`，不是数据库最新 config。

### 4.3 为什么 `uid` 要从账号来

`uid` 在观众侧只影响**头像**：

- 侧栏唱片机、移动端顶栏、首页入驻卡片都把 `uid` 传给 `AvatarImage`。
- `resolveAvatar` 用 uid 拼 `https://workers.vrp.moe/api/bilibili/avatar/<uid>`；没有 uid 就退化成静态 `avatar`。

既然每个主播必须有账号（`streamers.account_id NOT NULL`），发布时直接 join `accounts.uid` 即可，不再在 `streamers` 里重复存一列。**账号只禁用、不硬删**，保证已发布页面的 uid 永远能读到。

`userProfileUrl` 当前观众侧未使用，但为了 v1 产物与现有 JSON 一致，仍派生并输出。

### 4.4 空歌单与异常保护

- `songs.length === 0` 时**禁止发布**，API 返回 `PUBLISH_BLOCKED_EMPTY`。
- 原因：观众侧 `withIds()` 遇到空数组会抛错，页面会变成「没有找到主播」。
- 要清空歌单必须走单独的「清空并下线」动作（v1 可先不做），不能混在普通发布里。
- 发布前做一次产物自检：JSON 可解析、`songs.length > 0`、`config.title` 非空、背景图路径存在（若配置了）。
- 失败时保留上一版发布目录，不破坏线上。

### 4.5 契约测试

用现有 22 个主播数据做 golden test：

```text
data-local/streamers/<id>/{config,songs}.json
  → 迁移脚本导入 SQLite
  → 发布器生成 data-publish/streamers/<id>/*
  → 与原 JSON 深比较（忽略 songsUpdatedAt、背景图 URL 的域名/哈希差异；`sc` 的 number/string 差异视为等价）
```

要求：

- 22 个主播全部通过，才允许切换线上数据源。
- 测试跑在 `bun test` 里；新增字段必须同步更新投影和测试。
- v1 不做字段重命名/删除；只允许新增字段，且前端必须能忽略。

---

## 5. 发布与回滚

### 5.1 发布流程

单主播发布：

1. 取流级别锁（同一主播同时只能有一个发布）。
2. 校验：`songs.length > 0`、配置必填、背景图文件存在。
3. **创建歌曲快照**：读当前 `songs` 全表行 → 序列化 → 算 hash → 与最近一条相同则跳过，否则插入 `song_backups`，并删除该主播第 3 条及更早的。
4. 生成 `config.json` / `songs.json` 到临时目录。
5. 复制 active 背景图到临时目录的 `bg/<id>/`。
6. 生成 `streamers.json` 到临时目录：只包含已发布的主播；其他主播用它们的 `published_config_json`，本次发布的主播用刚生成的新 config。
7. 自检通过后写出（各 target 的一致性模型见下）：
   - `LocalDirTarget`：文件级原子替换——每个文件先写临时文件再 rename，`streamers.json` 最后；**不整目录 swap**，发布主播 A 不会删掉主播 B 的文件。
   - `CfWorkerTarget`：生成包含全部已发布产物的完整资产清单，作为一次 Worker 部署/版本上传，整包原子生效；不要逐文件覆盖线上。
   - `NginxTarget`：每次写**完整发布根快照**到新的 `releases/<ts>/`（包含所有已发布主播），再切软链；否则单主播发布会丢其他人的文件。
   - 中间态（仅 Local 文件级替换）可接受：观众按主播 id 直读 `config.json` / `songs.json`，只有首页 `streamers.json` 可能短暂滞后一个发布周期。
8. 更新 `published_rev = 发布开始时的 data_rev`、`published_config_json`、`last_published_at`。
9. 写审计 `published`。
10. 释放锁。

发布全部：按 `display_order NULLS LAST, id` 顺序逐个执行；单个失败则记录错误并**继续**发布其余主播，汇总返回 `results` 与 `failed`（HTTP 207），已成功的保持发布。

### 5.2 发布前歌曲备份

模型见 3.2 `song_backups`：

- 每个主播保留 2 条。
- 存 `songs` 表行（含 `id/position/source/field_provenance/deleted_at`），恢复后 id、排序、来源不丢。
- 只存歌曲，不存 config、别名、背景图。
- 恢复后 `songs_updated_at = 今天`。

### 5.3 未发布提示

- `data_rev != published_rev` 即「有未发布改动」。
- 显示位置：主播列表卡片、后台顶栏、发布按钮。
- 发布成功后清掉；发布失败保留。
- 调整首页顺序后提示「需重新发布全部主播」。

### 5.4 恢复

- 后台「歌曲备份」页列出最近 2 条：时间、歌曲数、「恢复」。
- 恢复流程：
  1. 二次确认（输入主播 id 或「恢复」）。
  2. 事务：删除当前 `songs` 行，按备份 `songs_json` 原 id 插回。
  3. `data_rev + 1`；`songs_updated_at = 今天`。
  4. **不自动发布**；页面显示「有未发布改动」，用户自己点发布。
- 恢复不影响 config、别名、背景图。
- 恢复后若直接发布、且歌单内容与某条已有备份完全相同，hash 去重会跳过，不会挤掉历史。
- 只有恢复后又编辑过，才会生成新快照，并按「保留最近 2 条」淘汰最旧的一条；这是预期行为。

### 5.5 发布目标

发布器只依赖一个接口：

```ts
interface PublishTarget {
  // 把生成的发布根写出去；返回可供展示的 URL 前缀
  write(files: PublishFiles): Promise<{ publicBaseUrl: string }>
}
```

v1 先实现：

- `LocalDirTarget`：写到 `data-publish/`，本地用 Vite 中间件或静态服务器预览。

后续按宿主决定实现：

- `CfWorkerTarget`：上传到 `data.vupsong.com` 对应 Worker（JSON + 背景图）；观众站继续在 CF。
- `NginxTarget`：每次把**完整发布根**（所有已发布主播）复制到 `/var/lib/songlist/releases/<ts>/`，再切软链；单主播发布不是只写该主播目录。

发布器不写死域名：背景图 URL 由 `PUBLIC_BASE_URL` 决定；为空时用相对路径 `/bg/...`，设置后生成绝对 URL。

### 5.6 缓存与 URL

- JSON：`Cache-Control: public, max-age=0, must-revalidate`（与当前数据源一致）。
- 背景图：文件名带内容哈希，`Cache-Control: public, max-age=31536000, immutable`。
- 替换背景图后，新 config 指向新哈希 URL；旧文件归档，不立即删。
- `streamers.json` 同样协商缓存，保证别名/标题更新后能及时生效。

---

## 6. 鉴权与权限

### 6.1 账号

- 只有开通后台的主播才有账号；建号严格走 1.4 的流程：主播联系 → 管理员核对 → 管理界面输入 UID 开通 → 告知主播。
- 每个主播必须有账号；`streamers.account_id` NOT NULL UNIQUE。
- 账号只能禁用，不能硬删；`streamers.account_id` 外键 `ON DELETE RESTRICT`。
- 不做邮箱、不做自助注册、不做自助找回；忘记密码 → 管理员重置。

### 6.2 登录、密码、会话

- 登录标识：B 站 UID + 密码。
- 密码哈希：`Bun.password` argon2id。
- 初始密码：12 位随机；7 天有效；`must_change_password = 1`；首登强制改密；改密后吊销其他会话。
- 登录限流：按 `UID + IP` 双维度，递增延迟；不要永久锁定（避免被故意锁死）。
- 登录错误统一提示「账号或密码错误」，不暴露 UID 是否存在。
- 会话：
  - 32 字节随机令牌；库内存 SHA-256；Cookie 只放原令牌。
  - `HttpOnly`、`Secure`、`SameSite=Lax`；生产用 `__Host-` 前缀。
  - 有效期 7 天；登录/改密时轮换；登出/改密/禁用时吊销。
  - `sessions.expires_at` 建索引，cron 清理过期会话。
- 管理员建议启用 TOTP 2FA；如果 v1 不做，至少要求长且唯一的密码。2FA 不阻塞 MVP。

### 6.3 CSRF 与限流

- 所有写接口校验 `Origin` / `Sec-Fetch-Site`。
- 双提交 CSRF token：登录后随会话生成并下发一个非 HttpOnly 的随机 token（存入 `sessions.csrf_token`，服务端与会话绑定；`/api/auth/me` 发现 cookie 缺失时原样补发），写请求带 `X-CSRF-Token` 校验；`POST /api/auth/login` 豁免 `X-CSRF-Token`（登录前尚无会话），仍校验 `Origin` / `Sec-Fetch-Site`。
- 登录接口单独限流；上传、发布、导入也限流（按账号 + IP）。
- 反向代理后要拿真实 IP：Nginx `real_ip` + CF `CF-Connecting-IP`；否则限流/审计会按代理 IP 统计。

### 6.4 管理员模式（方案 A）

- `accounts.role = 'admin'` 的账号可以访问任意主播的接口。
- 普通账号只能访问自己 `account_id` 对应的主播。
- 不做「默认只读 + 开启编辑」的 override 状态；管理员直接可写。
- 后台 UI 顶部显示「管理员编辑中」；破坏性操作（全量覆盖、删除、发布全部、恢复）要求输入主播 id 二次确认。
- 不记录所有管理员写操作；只记 6.5 的 6 类事件。

### 6.5 审计清单（只记这 6 类）

| action | 触发 | 记录内容 |
|---|---|---|
| `login_failed` | 登录失败（可选同时记成功） | uid、IP、时间 |
| `password_changed` | 用户改密 / 管理员重置 | target account |
| `account_changed` | 建号 / 禁用账号 | target account、变更摘要 |
| `import_replaced` | **全量覆盖**导入应用 | streamer、统计 |
| `published` | 单主播/全部发布 | streamer、`published_rev`、耗时 |
| `restored` | 恢复歌曲快照 | streamer、backup id、歌曲数 |

**不记**：普通歌曲增删改、管理员进入他人视图、删除背景图、追加导入、所有管理员写操作。

### 6.6 数据隔离

- 所有查询/写入都必须带 `streamer_id`，且 service 层从会话推导，不能只信 URL 参数。
- 中间件/统一 helper 做「当前账号能否访问该 streamer」的检查；普通用户只能访问 `account_id` 对应主播。
- 写 IDOR 测试：普通账号访问他人主播的歌曲、导入、备份、发布接口，全部返回 403/404。
- 管理员可以访问全部，但接口仍走同一套检查，只是角色短路。

---

## 7. 导入器

### 7.1 来源与 adapter

```ts
type ImportSourceType = 'excel' | 'starlwr' | '2some'

interface ImportAdapter {
  type: ImportSourceType
  parse(input: ParseInput): Promise<ParsedImport>
}

interface ParsedImport {
  sourceLabel: string
  rows: RawSong[]
  configPatch?: Partial<StreamerConfig>
  warnings: string[]
  errors: Array<{ row: number; message: string }>
}

interface RawSong {
  title: string
  singer?: string
  lang?: string
  genre?: string
  sc?: string
  paid?: string
  remark?: string
  video?: string
}
```

来源：

- `excel`：主播上传模板 Excel；服务端用 ExcelJS 解析。
- `starlwr`：songlist.cc / starlwr 共用；`api.starlwr.com/songlist/getView`，入参 `{ host, uid }`。UI 显示「songlist.cc / starlwr」。
- `2some`：Next.js Server Action；slug + 来源配置里的 `nextActionId`（默认旧值，可后台更新）；失效时返回明确错误。

现有脚本复用：

- `scripts/lib/songlistcc-convert.mjs` 的 `convertSonglistcc()` 纯函数 → `starlwr` adapter。
- `scripts/2some-to-json.mjs` 的字段映射 → `2some` adapter；抓取逻辑保留 CLI。
- `scripts/excel-to-json.mjs` 的解析部分 → `excel` adapter；写文件部分废弃。
- `scripts/json-to-excel.mjs` 反向导出保留，改用 ExcelJS。

### 7.2 导入流程

1. 选择来源（上传 Excel / 选已配置来源 / 手动新建）。
2. **先选模式：追加或全量覆盖**（默认追加）。
3. 服务端解析 → 归一化 → 写入 `import_staging`。
4. 计算两类冲突：**批内重复**与**库内同名**；1:N 时列出所有命中。
5. 预览页按歌名分组展示，用户逐组决策。
6. 确认后在一个 SQLite 事务中写入正式表（原子，失败全部回滚），记录 `import_batches`、写审计（仅全量覆盖）。
7. 不自动发布；页面显示「有未发布改动」。
8. 预览提供「全部按推荐」；用户未显式决策的行按推荐值应用，补完后仍为 `pending` 的行（批内重复的第 2+ 行、以及 1:N 库内同名行）必须手动决策。

解析阶段绝不写正式表；导入期间加互斥锁，避免两个导入同时写。

### 7.3 归一化与去重

```ts
function normalizeTitle(title: string): string {
  return title
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
}
```

- 只看规范化后的歌名；全半角、大小写、首尾/中间空白统一。
- **不**做繁简转换、标点剔除、相似度匹配——宁可多提示，不可错合并。
- 歌手、备注只作为预览判断依据，不参与「相同」判定。
- 忽略外部 ID；不跨主播比对。

### 7.4 追加 / 全量覆盖

**追加**：

| 选项 | 结果 |
|---|---|
| 跳过 | 该导入行不写入 |
| 仍新增 | 允许同名歌曲并存 |
| 沿用旧记录 | 保留旧行 id / position / 人工字段，导入行只填空字段 |

库内原有歌曲一律不动。

**全量覆盖**：

| 选项 | 结果 |
|---|---|
| 沿用旧记录 | 旧行保留身份、人工字段；position 采用导入顺序 |
| 当作新歌 | 旧行软删，导入行新建 |
| 未出现的旧歌 | 软删（`deleted_at`） |

- 全量覆盖必须二次确认：显示新增/删除/修改数量，输入主播 id 或「覆盖」。
- 空导入直接拒绝，不允许把歌单清空。
- 覆盖模式下，对命中旧歌的行选「跳过」，该旧歌也会软删；想保留旧歌请选「沿用旧记录」。
- 软删不物理删除，可在歌曲表格里恢复单首。

**1:N 同名**：一个导入行命中多首库内同名歌时，预览必须列出全部（歌手/语种/付费/备注），推荐决策保持 `pending`，让用户显式选「沿用哪一首」或「当作新歌」；不允许自动合并。

### 7.5 字段来源（provenance）

```json
{
  "title": "import:excel",
  "singer": "manual",
  "lang": "manual",
  "paid": "import:starlwr"
}
```

规则：

- `manual`：用户在后台手工改过，**任何导入都不覆盖**。
- `import:<source>`：某个来源写入的字段；**同一来源**再次导入时可以刷新该字段。
- 跨来源覆盖、或想强制覆盖 `manual`，必须在预览里逐字段勾选；默认不动。
- 这样既保护人工校正，又不会让 songlistcc 同步永远无法修正旧数据。

v1 不做 `suggested:*` 自动补全（没有 `song_catalog`）；字段空着就让用户填。

### 7.6 Excel 解析（ExcelJS）

- 模板：`public/songlist.xlsx`，两个工作表「歌曲列表」「站点配置」；表头/字段名不可改。
- 解析：
  - 小文件 `workbook.xlsx.load(buffer)`；大文件用 `ExcelJS.stream.xlsx.WorkbookReader`。
  - 限制：单文件 ≤ 5MB、≤ 10,000 行、≤ 20 列；超限直接拒绝。
  - 单元格值可能是富文本/公式/超链接对象，统一转字符串。
  - 缺表头、缺工作表、空歌名行：给出行级 warning/error。
- 字段映射与现有 `excel-to-json` 一致：
  - 「歌名」→ `title`；「歌手」→ `singer`（`;；&` → `、`）；「语种」→ `lang`；「类型」→ `genre`；「付费」→ `paid`；「歌切」→ `video`；「备注」→ `remark`。
  - 「站点配置」→ `configPatch`：标题、副标题、头像、主题色、手机端列数、口令模板、直播间 ID（背景图不自动应用，见 7.7）。
  - 主题色/头像的「!」前缀继续表示 `themeForced` / `avatarManual`。
- 反向导出：ExcelJS 打开模板、替换数据行与「填写内容」列；导出后人工检查模板样式。

### 7.7 配置补丁（opt-in）

- 默认**不应用** `configPatch`，只导入歌曲。
- 预览页提供「同时同步站点配置」开关，默认关闭。
- 开启后只同步安全字段：标题、副标题、头像 URL、主题色、口令模板、直播间 ID、手机端列数。
- **不同步 UID**：UID 是登录身份，只能管理员在账号里改。
- 背景图不自动下载/替换（避免导入时隐式上传）；需要换背景走单独的上传入口。
- 与歌曲应用在同一个 SQLite 事务中执行，任一失败整体回滚，不出现「歌改了、配置没改」的半状态。

### 7.8 抓取安全

- 来源类型固定；服务端按类型拼接固定域名与参数，不接受任意 URL。
- `starlwr` 白名单：`*.songlist.cc`、`*.starlwr.com`、`bot.starlwr.com`；`uid` 必须数字。
- `2some`：slug 只允许 `[a-z0-9-]`；`nextActionId` 从来源配置读取，缺失或失效时返回可读错误并提示更新来源配置。
- 远端抓取：超时、重试、响应大小上限；`redirect: 'manual'`，禁止跟随重定向到白名单外。
- 抓取失败不影响已入库数据；失败原因写入 `import_sources.last_error`。
- 每个来源加最小请求间隔，避免把上游打挂。

### 7.9 导入与发布的关系

- 导入只改数据库，不发布。
- 不单独做「导入批次回滚」；要撤销，恢复最近一次发布前的歌曲快照（会丢弃导入后的未发布改动）。
- 全量覆盖导入写审计；追加导入不写。

---

## 8. 歌曲 CRUD 与后台页面

> 完整接口的请求/响应、错误码、权限矩阵、后台页面规格见 [BACKEND-IMPLEMENTATION.md](BACKEND-IMPLEMENTATION.md) 第 5 / 8 节。

### 8.1 API

| 方法 | 路径 | 用途 |
|---|---|---|
| POST | `/api/auth/login` | 主播 ID / B 站 UID / `admin` + 密码登录 |
| POST | `/api/auth/logout` | 登出，吊销当前会话 |
| GET | `/api/auth/me` | 当前账号 + 可访问的主播 |
| POST | `/api/auth/password` | 修改自己的密码 |
| GET | `/api/streamers` | 自己的主播；管理员返回全部 |
| GET | `/api/streamers/:id` | 主播详情 + `dirty` |
| PATCH | `/api/streamers/:id` | 站点配置 |
| GET | `/api/streamers/:id/songs?keyword=&tag=&page=&pageSize=` | 分页查询 |
| POST | `/api/streamers/:id/songs` | 新增 |
| PATCH | `/api/streamers/:id/songs/:songId` | 编辑 |
| DELETE | `/api/streamers/:id/songs/:songId` | 软删 |
| POST | `/api/streamers/:id/songs/:songId/restore` | 恢复软删 |
| POST | `/api/streamers/:id/songs/reorder` | 批量重排 |
| POST | `/api/streamers/:id/imports/{excel,source}` | 上传 Excel / 从已配置来源抓取，返回 batch 与预览 |
| GET | `/api/imports/:batchId` | 预览数据 |
| POST | `/api/imports/:batchId/apply` | 应用决策 |
| DELETE | `/api/imports/:batchId` | 取消 |
| GET | `/api/streamers/:id/sources` | 来源配置 |
| POST/PATCH/DELETE | `/api/streamers/:id/sources[/:sourceId]` | 维护来源配置 |
| GET | `/api/streamers/:id/imports` | 导入批次历史 |
| GET | `/api/streamers/:id/backups` | 最近 2 条歌曲快照 |
| POST | `/api/streamers/:id/backups/:backupId/restore` | 恢复快照 |
| POST | `/api/streamers/:id/publish` | 发布单主播 |
| POST | `/api/publish` | 发布全部（管理员） |
| POST | `/api/streamers/:id/backgrounds` | 上传背景图 |
| GET | `/api/admin/accounts` | 账号列表 |
| POST | `/api/admin/streamers` | 新建主播（账号 + 空歌单主播同事务） |
| POST | `/api/admin/accounts` | 新建管理员账号 |
| PATCH | `/api/admin/accounts/:id` | 重置密码 / 禁用 / 改 UID |
| GET | `/api/admin/audit` | 审计日志（分页） |
| GET | `/api/health` | 健康检查 |

约定：

- 所有写接口：校验会话 + CSRF/Origin + 权限。
- 错误格式：`{ "error": { "code": "PUBLISH_BLOCKED_EMPTY", "message": "歌单为空，不能发布", "details": {} } }`。
- 分页：`{ items, total, page, pageSize }`；`pageSize` 默认 50，最大 200。
- 排序：歌曲按 `position, id`；主播按 `display_order NULLS LAST, id`。
- 发布/导入加锁；重复请求返回 409。
- 所有时间 ISO 8601 UTC；`songs_updated_at` 是 `YYYY-MM-DD`（Asia/Shanghai）。

### 8.2 后台路由

| 路由 | 用途 |
|---|---|
| `/login` | 登录（支持主播 ID / B 站 UID / 管理员 `admin`） |
| `/` | 管理员工作台（全部主播总览）；普通用户自动跳转至 `/streamers/:ownId/songs` |
| `/streamers/:id` | 重定向至 `/streamers/:id/songs` |
| `/streamers/:id/songs` | 歌曲表格：搜索、标签筛选、增删改、排序、软删恢复 |
| `/streamers/:id/import` | 导入向导：来源 → 模式 → 预览 → 应用 |
| `/streamers/:id/settings` | 标题/头像/主题/别名/口令/直播间/背景图 |
| `/streamers/:id/backups` | 最近 2 条歌曲快照 + 恢复 |
| `/admin/accounts` | 建号、重置密码、禁用 |
| `/admin/audit` | 审计日志 |

- 管理员访问任意 `/streamers/:id/*`；普通账号只能访问自己的，且不展示多主播概览页。
- 修改密码（首登强制改密与主动改密）统一在全局 `ChangePasswordModal` 弹窗完成，不单设 `/change-password` 路由。
- 后台 SPA 完整支持亮色 / 暗黑 / 跟随系统三种主题切换。
- **不做 `/admin/status` 与状态页**：服务器/数据库状态查看暂缓（0.3），不要为它加接口或菜单；公开 `/api/health` 只给外部 uptime 探针用。
- 顶部固定显示「有未发布改动」/「管理员编辑中」。
- 发布按钮：单主播发布；管理员额外有「发布全部」。

### 8.3 交互细节

- 歌曲表格：分页 + 关键词（歌名/歌手）+ 标签筛选；标签筛选用应用层拆分过滤，不用 `LIKE '%tag%'` 误匹配。
- 新增/改名时用 `normalizeTitle` 做同名检查，**只提示不阻止**。
- 手工编辑字段标 `manual`。
- 删除是软删，列表可切换「显示已删除」，可恢复。
- 排序：拖拽或上/下移；保存时一个事务重写该主播所有 `position`（或临时偏移避免冲突）。
- 背景图上传后显示预览、尺寸、大小；替换前提示「旧图会归档」。
- 发布前显示 diff 摘要：歌曲数、配置是否有改动、背景图是否变化。

### 8.4 搜索与标签

- 单主播千行以内，`title/singer LIKE '%kw%'` 足够；不为它上 FTS5。
- 标签筛选需要拆分 `genre/lang`：可以在应用层对当前主播的歌曲做一次过滤（千行可接受），或建 `song_tags` 表。v1 先用应用层过滤，数据到万级再优化。
- 计数（tag 数量）仍按拆分结果统计，和观众侧 `songTags()` 语义保持一致。

---

## 9. 图片上传与处理

### 9.1 存储

- 原图（私有，不对外）：
  `/var/lib/songlist/uploads/streamers/<id>/backgrounds/original/<uuid>.<ext>`
- 被替换的原图：
  同目录 `archive/<uuid>.<ext>`
- 优化图缓存（私有）：
  `/var/lib/songlist/uploads/streamers/<id>/backgrounds/optimized/<hash>-mobile.webp`
  `/var/lib/songlist/uploads/streamers/<id>/backgrounds/optimized/<hash>-desktop.webp`
- 发布时复制到发布产物：
  `<发布根>/bg/<id>/<hash>-mobile.webp`
  `<发布根>/bg/<id>/<hash>-desktop.webp`
- 本地开发时把 `/var/lib/songlist` 换成 `data/uploads`。

### 9.2 处理流程

1. 上传接口校验：登录 + 权限 + 速率限制；`Content-Type` 不可信，读 magic bytes / 解码验证。
2. 限制：单文件 ≤ 5MB，像素 ≤ 4096×4096；拒绝 SVG/GIF/动图；只接受 JPEG/PNG/WebP。
3. 用 `Bun.Image`：
   - `maxPixels: 4096 * 4096`；
   - `autoOrient: true`（按 EXIF 转正）；
   - mobile：长边 1080；desktop：长边 1920；`fit: 'inside'`、`withoutEnlargement`；
   - webp quality 45（mobile）/ 50（desktop）。
4. 重新编码会自然去掉 EXIF/GPS 等元数据；原图私有留存。
5. 计算内容 hash；写 `background_images`（新行 active，旧行 archived）；旧文件移到 `archive/`。
6. 处理串行执行；1C1G 上不放并发大图。
7. 发布时把 active 的优化图复制到发布根。

### 9.3 限制与配额

- 每主播原图总量上限 100MB（可配置）；超限拒绝上传并提示删除旧图。
- 磁盘剩余 < 20% 时拒绝上传并告警。
- 归档图不自动删；需要清理时按「非 active 且超过 N 天」批量删。
- 上传临时文件处理完立即删除；失败也要清理。

### 9.4 格式与回退

- v1 统一输出 WebP。2026 年的主流浏览器都支持，观众侧 `<img>` 不需要 `<picture>` 回退。
- 如果后续要兼容极老浏览器，再生成 JPEG 并把 `config.bg` 扩展成 `{ webp, jpeg }`；v1 不做。
- 背景图 URL 用内容哈希，换图后不会命中旧缓存。

---

## 10. 部署与运维

### 10.1 本地开发（现在就能跑）

目标：没有服务器也能把后台完整跑通。

```text
bun install
bun run db:migrate
bun run dev:api        # Elysia，127.0.0.1:3000
bun run dev:admin      # Antdv-Next 后台，代理 /api
bun run dev            # 现有观众站
bun run publish:local  # 生成 data-publish/
```

- SQLite 文件：`data/app.db`（gitignored）。
- 发布根：`data-publish/`（gitignored）。
- 观众站开发时把 Vite 中间件指向 `data-publish/`（含 `/streamers.json`、`/streamers/*`、`/bg/*`），或把 `data-publish` 复制到 `data-local` 同构目录；阶段 1 再做。
- 后台用 `admin.localhost` 或 `localhost:5173` + `/api` 代理（观众站用 `localhost:5174`）；Cookie 本地不要求 `Secure`。

### 10.2 上线阶段（服务器买了之后）

服务器：HostYun 香港 EPYC 1C/1G；Nginx/Caddy + systemd + Bun。

- API：`bun run apps/api/src/index.ts`，监听 `127.0.0.1:3000`。
- 后台 SPA：`admin.example.com` 子域；Nginx 静态 + `/api` 反代。
  - 不要用 `/admin` 路径：主播 id 是任意路径段，会冲突。
  - 若后台走 CF 橙云：配 `real_ip_header CF-Connecting-IP` + CF IP 段，否则限流/审计拿不到真实 IP。
- 数据库：`/var/lib/songlist/app.db`；WAL + FK + busy_timeout。
- 原图：`/var/lib/songlist/uploads/`；Nginx 不暴露。
- 防火墙：只开 22/80/443；fail2ban；SSH 仅密钥、非 root。
- 不在服务器上跑构建；本地构建后上传产物。
- 1C1G 上图片处理串行；API 内存限制按实际观察调整。

### 10.3 观众侧两种宿主

**B（当前默认）：观众站继续在 Cloudflare**

- 观众站 Worker 不动。
- 数据 Worker（`data.vupsong.com`）增加 `bg/`，发布器把 JSON + 背景图一起传上去。
- 后台/API 在香港；管理员用 `admin.example.com`。
- 优点：不动 DNS、观众性能不变、后台挂了观众不受影响。
- 注意：CF token 只授数据 Worker 的 Workers Scripts:Edit；放 systemd `EnvironmentFile`，可轮换。

**A：观众站搬香港**

- Nginx 同时服务观众站、后台 SPA、`/api` 反代。
- 发布根用 `releases/<ts>/` + 软链，原子切换（这里是文件目录，不是数据库表）。
- 背景图与 JSON 同源；`PUBLIC_BASE_URL` 留空。
- 上线前先降 DNS TTL、保留 CF 回退一周、准备代码/数据双回滚。

**决策时看**：国内 p95 延迟、CF 稳定性/政策风险、1C1G 是否扛得住图片与并发、运维成本。开发阶段不实现任何一边的专属逻辑。

### 10.4 备份与恢复

业务回滚（用户视角）：

- `song_backups` 每个主播 2 条，发布前自动生成；后台「恢复」按钮。

灾备（运维视角）：

- 每日 `VACUUM INTO` 备份 SQLite，连同原图目录 rsync 到阿里云。定时可用系统 crontab，也可直接用 Bun 内置的 `Bun.cron()`（本机 1.3.14 已验证可用；进程由 systemd 常驻拉起）；二选一，不重复设。
- 保留 7 日 + 每月 1 份长期；定期做恢复演练。
- 发布产物（`data-publish/` 或 release 目录）也保留最近一份，便于快速回退。
- 密钥不放进备份；备份文件权限 600；必要时加密。
- 每季度恢复演练：拿备份起临时实例，验证数据 + 图片 + 发布。

### 10.5 监控与安全

- 外部 uptime 监控：观众站、`/api/health`、数据源。
- 告警：磁盘、备份失败、API 5xx、登录失败突增。这些走服务器侧 / 外部服务，**不在后台做服务器或数据库状态展示页**（1C1G 性能顾虑，暂缓）。
- 排查方式：登录服务器看 journald / Nginx 日志、SQLite 状态；不要为后台加指标采集或状态接口。
- 日志：Nginx access/error、API、审计；logrotate；保留 30 天。
- 安全头：HSTS、`X-Content-Type-Options`、`Referrer-Policy`、CSP（后台需要 `style-src 'unsafe-inline'` 以兼容 CSS-in-JS）。
- 依赖更新：每月 `bun update` + 测试；Elysia 锁 1.4.x；Antdv-Next 按 semver 更新，更新后跑 admin 构建。

---

## 11. 迁移路径

> 顺序不是最关键的，**门槛**才是：22 个主播的发布产物与现在一致、备份/恢复验证通过，才允许切线上。

### 阶段 0：准备（3–5 天）

- **开工前建分支**：确认主分支工作区干净后切出独立开发分支（如 `git switch -c feat/backend`）；在阶段 2 全量 parity 通过并准备切换前，所有开发与迁移工作都在该分支进行，不直接提交到主分支。
- 四项集成验证：
  1. Antdv-Next 在 Bun/Vite 下跑通 Table/Form/Upload，并接入 `presetAntd()` + `AntdvNextResolver()`；
  2. Bun.Image 在目标环境输出 WebP、`maxPixels` 生效；
  3. Elysia 1.4 + Zod + Eden treaty 类型在 admin 里能通；
  4. `LocalDirTarget` 能生成一版完整发布目录。
- 写 `docs/data-contract.md`（第 4 节内容）。
- 建 `apps/api`、`apps/admin`、`packages/shared` 骨架；`apps/web` 先不动。

### 阶段 1：纵向切片 MVP（3–5 周）

- 表：`accounts` / `streamers` / `songs` / `song_backups` / `sessions` / `audit_logs` / `background_images` / `streamer_aliases`。
- 登录、首登改密、管理员建号。
- 主播设置页。
- 歌曲表格：分页、搜索、增删改、软删、排序。
- Excel 导入（阶段 1 临时直写版：复用 `ExcelJS` 解析，不走 `import_staging` 预览，仅支持确认后直接按 `append`/`replace` 事务写入；阶段 3 上线完整向导后下线）。
- 发布到 `data-publish/`；`data_rev/published_rev` + 未发布提示。
- 发布前歌曲备份 + 恢复（不自动发布）。
- golden test：22 个主播导入 → 发布 → 与原 JSON 对比。
- **验收**：一个主播能完整走通「改歌 → 发布 → 恢复 → 再发布」，观众站用本地发布目录正常显示。

### 阶段 2：迁移（1–2 周）

- 迁移脚本先 `--prepare` 产出候选清单（id/uid/title/歌曲数）供管理员核对；管理员按 1.4 的流程逐个建账号（管理界面输入主播 id/标题/UID；初始密码随机、首登改密）；账号建好后 `--apply` 导入数据，UID 与 `config.uid` 不一致就中止。
- 导入歌曲、config、别名、order；背景图：
  - 仓库内 `/bg/` 复制进原图目录；
  - 外链下载（补 `https:`）后重新编码；
  - 旧图归档。
- `data-local/song-database.json` **不使用**；`song_catalog` 不做。
- 影子发布：新旧两份产物 diff；22 个全过再切。
- 旧静态站/旧数据源保留，随时可回退。

### 阶段 3：导入向导（2–3 周）

- `import_staging` + 预览 + 1:N 同名分组 + 逐字段覆盖。
- `starlwr` / `2some` 来源配置与同步。
- 字段 provenance（`manual` / `import:<source>`）。
- 全量覆盖二次确认 + 审计。
- 导入批次历史（仅展示，不承担回滚）。

### 阶段 4：上线（1–2 周）

- 买服务器；部署 API/后台；备份任务；监控。
- 测香港速度；决定观众侧 A/B 方案；实现对应 `PublishTarget`。
- 安全加固：SSH、防火墙、fail2ban、TLS、安全头、真实 IP。
- 恢复演练。

### 阶段 5：开放

- 管理员通过原联系方式把账号与初始密码告知主播；先 1–2 个主播试用。
- 观察发布失败、图片处理、导入错误；再全量。

### 迁移期注意

- `data-local/` 继续保留为只读快照，直到新链路稳定。
- `public/streamers/example` / `unavailable` 不迁入数据库，继续作为仓库示例/测试数据。
- `scripts/studio.mjs` 退役前，先提供等价的 CLI：`publish:local`、`deploy:admin`、`backup`。
- `AGENTS.md` / `README.md` / `docs/deploy.md` / `docs/guide.md` 要同步更新；否则后续 agent 会按「无后端」的旧说明做事。

---

## 12. 与原项目对应关系

| 原概念 | 新位置 |
|---|---|
| `config.json` | `streamers` + `accounts.uid` + `streamer_aliases` + active `background_images` |
| `songs.json` | `songs` 表（发布时投影回 JSON） |
| `data-local/streamers/order.json` | `streamers.display_order` |
| `public/bg/<id>/` | `background_images` + 发布根 `bg/<id>/` |
| 运行时 `withIds()` 编号 | 前台仍按行序生成；数据库 `id` 只做内部标识 |
| `songTags()` / `songLangs()` | 保持不变；`genre` / `lang` 原样入库存字符串 |
| `theme.ts` / `theme-seed.mjs` | 抽到 `packages/shared`，前后台共用 |
| `scripts/studio.mjs` | 退役；功能由后台 + CLI 替代 |
| `scripts/songlistcc-fetch-to-json.mjs` | `starlwr` adapter + 来源配置 |
| `scripts/2some-to-json.mjs` | `2some` adapter |
| `scripts/excel-to-json.mjs` | `excel` adapter（ExcelJS） |
| `scripts/json-to-excel.mjs` | 保留反向导出（ExcelJS） |
| `scripts/publish.mjs` | `LocalDirTarget` + 后续 `CfWorkerTarget` / `NginxTarget` |
| `data-local/song-database.json` | 不使用（旧数据） |

---

## 13. 风险与默认决策

| 风险 | 应对 |
|---|---|
| Elysia 1.4 / v2 迁移 | 锁 1.4.x；升级前跑全量测试；必要时换 Hono |
| ExcelJS 内存高 | 限 5MB / 10k 行；流式读取；子进程/超时 |
| Bun.Image 在目标 Linux 的兼容性 | 阶段 0 用真实图验证；不行回退 sharp（子进程 + 并发 1） |
| SQLite 单写者阻塞 | 解析/写 staging 分批；应用单事务；发布/导入加锁 |
| 1C1G 内存 | 图片串行、限像素/大小；不在服务器构建；观察后加 swap |
| 只有 2 份歌曲备份 | 接受；发布是提交点；灾备另有每日 DB 备份 |
| 配置不可回滚 | 接受；配置改动风险低，背景图归档保留 |
| 发布清单泄漏未发布配置 | `published_config_json`；清单只用已发布 config |
| 首页顺序变更影响清单 | 提示「需重新发布全部」；发布全部时统一生成 |
| CF / 香港决策拖延 | 发布器只写本地目录；适配层后置 |
| 后台查看服务器/数据库状态 | 暂不做；1C1G 性能优先，靠外部 uptime + 登录服务器排查 |

默认决策（不再单独确认）：

- 管理员直接可写，不做 override 状态。
- 每个主播必须有账号；建号走「主播联系 → 管理员核对 → 管理界面输入 UID → 告知主播」，CLI 只引导首个管理员。
- Bun 的下载缓存重定向到项目内 `.bun-cache/`，不使用磁盘级全局 store。
- v1 发布 JSON 不改结构。
- 不做 `song_catalog`、不做配置版本、不做发布 release 表。
- 背景图输出 WebP，不做 JPEG 回退。
- 后台用子域，不用 `/admin` 路径。
- 主播 id 小写 ASCII；中文只做别名。

---

## 14. 本次修订记录

相对 2026-11-23 版：

1. **观众侧迁移后置**：后台先做；服务器买了、测速后再定 CF / 香港；发布器改为本地输出 + 可插拔 target。
2. **备份简化**：从「导入批次备份 + 可回滚」改为「发布前只备份歌曲表行，每个主播 2 份，hash 去重」；回滚只改数据、不自动发布；导入回滚并入同一机制。
3. **发布契约冻结**：v1 不改现有 `config.json` / `songs.json` / `streamers.json` 结构；DB 内部字段通过投影隔离；增加 `published_config_json` 解决清单泄漏未发布配置。
4. **账号**：明确每个主播必须有账号，`streamers.account_id NOT NULL`；uid 从 `accounts.uid` 来；账号只禁用不硬删。
5. **审计缩减**：只记 6 类事件；去掉管理员进入视图、删背景图、所有管理员写操作。
6. **管理员权限**：确定方案 A（直接可写 + UI 提示 + 破坏性二次确认），不做 override 状态。
7. **Excel**：`xlsx@0.18.5` → ExcelJS；导入/导出共用。
8. **图片**：sharp → Bun.Image；限 5MB / 4096×4096；串行 + 配额 + 归档。
9. **删除 `song_catalog`**：v1 不做跨主播补全；`data-local/song-database.json` 不使用。
10. **id 规范**：小写 ASCII slug；中文只做别名；显式 lowercase 保持大小写不敏感。
11. **仓库结构**：最终 Bun workspace，但 `apps/web` 搬迁后置，先建 api/admin/shared。
12. **去掉 `releases` 表 / 配置版本**：用 `data_rev / published_rev` + 审计日志表达发布状态。
13. **Antdv-Next 不再列为风险**：已在 `fkzlzx-next` 实战使用；移除「年轻 / API 变动」风险，也不再建议锁版本。
14. **状态页暂缓**：不在后台实现服务器/数据库状态查看（1C1G 性能顾虑）；只保留公开 health + 外部 uptime 与服务器日志。
15. **建号流程写实**：固定为「主播联系管理员 → 核对身份/UID → 管理界面新建主播 → 告知初始密码」；`create-admin` CLI 仅作首个管理员引导；迁移脚本不再自动建真实账号，只产出候选清单并在管理员建号后导入数据。
16. **Bun 缓存留在项目内**：`linker = "hoisted"` + `[install.cache] dir = "./.bun-cache"`，避开 `~/.bun/install/cache` 这类磁盘级全局 store；明确 Bun 最低 1.3.14（`Bun.Image` / `Bun.cron()` 已在本机验证）。
17. **发布一致性模型写死**：Local 用文件级替换不整目录 swap；CF 用完整资产清单整包部署；Nginx target 每次写完整发布根再切软链；仅 Local 存在清单短暂滞后的中间态。
