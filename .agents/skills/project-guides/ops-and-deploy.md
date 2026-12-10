# 生产运维、部署流程与项目踩坑指南

> 本指南记录 `songlist-multi` 生产服务器拓扑、Windows 本地发布到 VPS 的标准操作、Cloudflare 同步机制，以及前后端开发过程中踩过的典型坑，供后续开发与运维直接复用。
> **安全红线**：严禁将任何密码、SSH 私钥内容、`CF_API_TOKEN`、`CF_ACCOUNT_ID`、`.env` 或含敏感信息的 `prompt.md` 写入仓库或输出到日志。

---

## 1. 生产环境拓扑（方案 B：读写隔离）

| 组件 | 托管位置 | 公开地址 / 标识 | 说明 |
| --- | --- | --- | --- |
| 观众端前端 | Cloudflare Workers | Worker `songlist`（根目录 `wrangler.jsonc`） | 纯静态 SPA，无运行时后端依赖；联动 GitHub `main` 自动构建 |
| 静态数据 CDN | Cloudflare Workers Static Assets | `https://data.vupsong.com`（Worker `vupsong-config-data`） | 托管 `streamers.json`、`streamers/<id>/{config,songs}.json`、`bg/<id>/*.webp` |
| 管理后台 + 后端 API | 香港 Debian 13 VPS | `https://admin.vupsong.com`（VPS IP：`38.147.188.229`） | Cloudflare DNS A 记录保持**灰云（仅 DNS）**，TLS 由 VPS 上 Let's Encrypt 维护 |

### VPS 关键路径与服务

- **SSH 登录**：`ssh -o IPQoS=none -i C:\Users\11912\.ssh\id_ed25519 root@38.147.188.229`（已禁用密码登录、仅允许公钥；UFW 仅放行 `22/80/443`，Fail2ban 保护 `sshd`）。
- **机器规格**：Debian 13 (trixie)，1C1G RAM + 1G `/swapfile`。**严禁在 VPS 上跑前端 Vite 构建**，管理后台必须在本机执行 `bun run build:admin` 后上传产物。
- **后端代码目录**：`/opt/songlist`（运行用户 `songlist:songlist`，systemd 单元 `songlist-api.service`，监听 `127.0.0.1:3000`，`MemoryMax=768M`）。
- **后台前端目录**：`/var/www/songlist-admin`（Nginx `/etc/nginx/sites-available/admin.vupsong.com.conf` 托管，反代 `/api/` 至 `127.0.0.1:3000`）。
- **数据库与文件**：
  - SQLite（WAL）：`/var/lib/songlist/app.db`
  - 上传原图/优化图：`/var/lib/songlist/uploads`
  - 本地发布镜像快照：`/var/lib/songlist/publish`
  - 环境变量（含 CF 凭证）：`/etc/songlist/api.env`（权限必须为 `root:songlist 640`，便于 `su -s /bin/bash songlist` 执行迁移/备份脚本）
  - 每日定时备份：`/var/backups/songlist/daily/`（`songlist-backup.timer` 每日 03:30，备份文件权限 `600`）
  - 主播初始密码归档：`/root/streamer-initial-credentials.tsv`（`root:root 600`）

---

## 2. Windows 本地发布到 VPS 标准流程

### 为什么不用管道直接 `cat script | ssh`？

Windows 本机未安装 `rsync`，且跨区网络链路在 SSH 大块 stdin 管道传输时偶尔会在 KEX 阶段超时。**稳定做法**：始终加 `-o IPQoS=none`，先本地打包再 `scp` 上传发布包与 LF 换行部署脚本，最后远程执行。

### 标准发布步骤

1. **本机校验与构建**：
   ```powershell
   bun run lint && bun run typecheck && bun test --timeout 15000 && bun run build:admin
   ```
2. **打包上传**（排除 `node_modules`、`.git`、`data*`、`prompt.md`、`*.db`）：
   - 仅当 `apps/api/package.json` 新增运行时依赖时才需要在 VPS 上跑 `bun install --production`；仅改 `apps/admin` 依赖已打包进 `apps/admin/dist`，VPS 无需安装依赖。
   - 打包包含：`apps/api/src`、`apps/api/drizzle`、`apps/api/package.json`、`apps/admin/dist`、`packages/shared`、`packages/viewer-ui`、`package.json`、`bunfig.toml`。
3. **VPS 侧原子切换**：
   - 先做发版前备份：`su -s /bin/bash songlist -c 'set -a && source /etc/songlist/api.env && set +a && cd /opt/songlist && bun apps/api/src/cli/backup.ts'`
   - 解压覆盖 `/opt/songlist`，清空并拷贝 `/opt/songlist/apps/admin/dist/.` 到 `/var/www/songlist-admin/`，修复属主 `chown -R songlist:songlist`。
   - 若有新 Drizzle SQL 迁移，执行：`su -s /bin/bash songlist -c 'set -a && source /etc/songlist/api.env && set +a && cd /opt/songlist && bun run db:migrate'`
   - 重启并健康检查：`systemctl restart songlist-api.service && sleep 2 && curl -fsS http://127.0.0.1:3000/api/health`
4. **Windows 本地验证 HTTPS**：
   - Windows 自带 `curl.exe` 的 Schannel 校验 Let's Encrypt CRL 时可能报 `CRYPT_E_REVOCATION_OFFLINE`，建议改用 `bun -e "const r = await fetch('https://admin.vupsong.com/api/health'); console.log(r.status, await r.text())"` 验证。

### Nginx 1.26 配置避坑

- HTTP/2 写法必须用 `listen 443 ssl; http2 on;`（避免已弃用的 `listen 443 ssl http2;`）。
- Nginx 中任何 `location` 块只要写了 `add_header`，就会**丢弃** `server` 级所有 `add_header`；因此 `location /` 与 `location /assets/` 必须显式重复 HSTS、CSP、`X-Frame-Options`、`X-Content-Type-Options`、`Referrer-Policy` 等安全响应头。

---

## 3. Cloudflare 同步与自动构建要点

### `CfWorkerTarget` 三步直传协议（`apps/api/src/publish/targets/cf.ts`）

- 纯 REST Direct Upload API，无需在 VPS 安装 Node/wrangler。
- 每次发布先原子写入本地 `PUBLISH_DIR`（保留其他主播文件），再扫描全目录构建整包 manifest 推送：
  1. `POST .../assets-upload-session`：使用 `Bearer CF_API_TOKEN`，提交 `{ manifest }`（32 位 hex hash + size，不含 `_headers`）。
  2. `POST .../workers/assets/upload?base64=true`：使用 Step 1 返回的 **`Bearer <uploadSessionJwt>`**（不是 API Token！）；若 `buckets` 为空则跳过。
  3. `PUT .../workers/scripts/{workerName}`：使用 `Bearer CF_API_TOKEN`，在 `metadata.assets.config._headers` 中提交跨域与缓存头策略。
- `remove(paths, updateFiles)` 与 `write()` 共用同一套整包快照推送逻辑：下线或删除主播时，先重写 `streamers.json`、再移除本地目录并整包推送，Cloudflare 侧旧静态文件自动原子消失。

### 避免后台改动触发观众端无效构建

- 观众端 Worker `songlist` 绑定 GitHub `main` 自动构建，由于根 `package.json` 使用了 Bun `workspace:*` 依赖，Cloudflare 构建环境必须使用 `bun install && bun run build`。
- 在 Cloudflare Workers Builds 的 **Build watch paths** 中配置 **Exclude paths**：
  ```text
  apps/**
  deploy/**
  docs/**
  scripts/**
  .agents/**
  *.md
  ```
  或单次提交在 commit message 中附带 `[skip ci]`，即可避免仅改后台/后端时触发观众端构建。

---

## 4. 前后端开发与依赖踩坑备忘

### 前端（`apps/admin`）

1. **Cropper.js v2（`^2.3.1`）**：
   - 使用具名导入 `import { Cropper } from 'cropperjs'`（满足 `oxlint` `import/no-named-as-default`）。
   - 通过 `new Cropper(img, { container, template })` 命令式挂载 Web Components，无需改动 Vite Vue `isCustomElement` 配置，也无需引入外部 CSS。
   - 在 `cropper-selection` 的 `change` 事件中校验选区是否完整落在图片可视边界内，防止裁出黑边；切换比例/旋转后调用 `fitSelectionInsideImage()` 自动居中收缩。
   - **Vite 预构建缓存坑**：大版本升级第三方依赖（如 `cropperjs` 1.x → 2.x）时，若 `bun run dev:admin` 正在运行，需清空 `apps/admin/node_modules/.vite` 并重启开发服务，否则会命中旧预构建产物导致具名导出 `undefined`。
2. **Antdv-Next 常用组件 API**：
   - `<ADropdown>` 使用 `:menu="menuProps" @menuClick="handler"`，不再使用旧版 `#overlay`。
   - `<ATextarea>` 注意大小写为 `Textarea`（不是 `TextArea`）。
   - `<ATour>`（非管理员新手引导 `OnboardingTour.vue`）：`target` 回调遇到隐藏元素（如移动端折叠侧栏）应返回 `null` 居中展示，避免箭头指向屏幕外；需与未读公告自动弹窗错峰（`suppressAutoPopup`），防止双遮罩冲突。
   - `<AImage>` + `<AImagePreviewGroup>` 用于收款码/联系码点击查看大图，二维码图片容器统一加白底（`bg-white`）防止暗黑模式下扫码反色。**重要避坑（`@v-c/image` 官方 Bug）**：`<AImagePreviewGroup>` 必须显式传入 `:items="string[]"`（注意 `ImageElementProps` 声明缺陷会把 `loading` 等标成必填，优先传 URL 字符串数组），且子 `<AImage>` **禁止**在模板中传内联对象字面量（如 `:classes="{ ... }"`、`:styles="{ ... }"`、`:preview="{ ... }"`），须提取为常量或 `computed`；否则未传 `items` 时会触发 `PreviewGroup` → `slots.default()` → `AImage` → `useRegisterImage` 无限递归更新（Vue 开发态报 `Maximum recursive updates exceeded`，生产构建无递归保护会直接卡死主线程）。
   - `<AAlert>` 提示条按需加 `closable` 允许用户关闭。

### 后端（`apps/api`）

1. **数据库约束与单测同步**：
   - `audit_logs.action` 严格限定 6 类 CHECK 枚举（`login_failed` / `password_changed` / `account_changed` / `import_replaced` / `published` / `restored`），主播下线与删除等事件统一归入 `account_changed` 并通过 `detail.change` 细分。
   - 新增 Drizzle 表或索引后，除运行 `bun run db:generate` 生成迁移外，须同步更新 `apps/api/test/db.test.ts` 的 `EXPECTED_TABLES` 与 `EXPECTED_INDEXES`。
2. **Zod + Eden Treaty 类型兼容**：
   - 可选请求字段避免在入参 schema 上滥用 `.default(...)`（否则 Eden Treaty 推导出的前端调用类型会把该字段视为必填），应在 service 层做默认值兜底（如 `insertPosition ?? 'end'`）。
3. **Excel 与外链迁移规则**：
   - `apps/api/src/importers/excel.ts` 必须始终读取 `workbook.worksheets[0]`（单表规则，`features-v2.test.ts` 强断言）。
   - 判断本地路径 `/bg/...` 时必须排除协议相对 URL `//...`（`trimmed.startsWith('/') && !trimmed.startsWith('//')`）。
   - 后台不保存外链背景图 URL，所有背景图均转码为自有 WebP 随发布推送至 `data.vupsong.com/bg/<id>/`。
4. **账号生命周期与发布隔离**：
   - 禁用账号（`accounts.status = 'disabled'`）可勾选同步下线观众端页面；禁用状态下禁止单主播发布（`409 ACCOUNT_DISABLED`），且「发布全部」自动跳过。
   - 永久删除主播（`DELETE /api/admin/streamers/:id`）若曾发布过，先执行 `purgePublishedStreamerAssets()` 撤下线上文件，再单事务清理 `songs` → `streamers`（级联子表）→ `accounts`（仅限 `user`），最后尽力删除 `UPLOAD_DIR/streamers/<id>`。
5. **歌曲插入位置**：
   - `POST /api/streamers/:id/songs` 支持 `insertPosition: 'end' | 'start' | 'after'` 与 `insertAfterRow`（1 起始），插入开头或指定行后会在同一事务内按步长 `10` 重排有效歌曲 `position`。
