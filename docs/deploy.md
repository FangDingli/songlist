# 部署(Cloudflare)

## 站点部署

1. 把仓库推到 GitHub。
2. Cloudflare 控制台 → Workers & Pages → 创建 Pages 项目 → 连接该仓库。
3. 构建配置:框架预设选 Vite;构建命令 `npm run build`;输出目录 `dist`。
   建议加环境变量 `NODE_VERSION=22`。
4. **SPA 回退**:本项目按路径区分主播,依赖「未匹配路径回退 index.html」;
   构建产物中不要放 404.html(CF Pages 无 404.html 时自动启用 SPA 回退)。
5. 绑定自定义域名(根域或泛解析,国内访问稳定性明显更好)。

**SPA 路由注意**:本项目按路径区分主播(如 `/qixuan`),依赖「未匹配路径回退到
index.html」的 SPA 行为。CF Pages 在构建产物没有 404.html 时会自动启用该回退,
**不要**在 dist 里放 404.html,也不要在项目设置里关闭 SPA 模式。

## 自定义域名(域名在其他注册商时)

两种方式:

- **NS 迁移到 Cloudflare 托管(推荐)**:CF 控制台 Add a domain → 按提示到注册商处
  把 DNS 服务器改为 CF 分配的两个 NS → 生效后绑定域名全自动,根域也能用。
- **保留原 DNS,加 CNAME**:项目里添加子域名后,到注册商解析处加 CNAME 指向
  项目提示的目标值,回 CF 验证。根域名此方式较麻烦,建议绑定子域名。

注意:Workers 项目的自定义域必须在**项目内**添加(它会自动创建 DNS 记录);
若先手动在 DNS 里建了同名记录,添加时会报 "externally managed DNS records" 错,
把手动记录删掉再添加即可。

## 数据源部署（读写隔离与静态发布）

本项目采用**读写隔离架构**：日常数据在管理后台（`apps/api` + `apps/admin`，SQLite `data/app.db`）维护，手动点击「发布」后输出纯静态 `streamers.json`、`streamers/<id>/{config,songs}.json` 与 `bg/<id>/*.webp` 产物（本地默认输出到 `data-publish/`）。观众端纯静态运行，不直连后端或数据库。

### 新链路（管理后台 + 本地/云端发布）

> 完整 Debian 13 VPS 上线、HTTPS 证书、Cloudflare `CfWorkerTarget` 发布、每日灾备与恢复演练步骤见 **[生产部署与运维手册（docs/deploy-vps.md）](deploy-vps.md)**。

1. 在管理后台维护歌单、站点配置与双端背景图，保存后触发未发布提示。
2. 点击「发布」（或运行 `bun run publish:local`）生成静态产物到 `data-publish/`；每次发布前自动保存歌曲快照。
3. 从历史 `data-local/` 迁移现有主播数据：
   - 先运行 `bun run migrate:prepare` 核对全部主播 id 与 B 站 UID；
   - 管理员在后台「账号管理」开通对应主播账号；
   - 运行 `bun run migrate:apply` 迁入配置、歌曲、别名、首页顺序及本地/外链背景图，校验无误后发布。
4. 本地开发预览观众端（`bun run dev`，端口 `5174`）优先代理 `data-publish/`，回退 `data-local/`。

### 旧数据源与回退方式（保留用于过渡期回退）

历史主播的 `config.json` / `songs.json` 仍保留在 `data-local/streamers/<id>/`（gitignored）与 Cloudflare **Worker 静态资产** `vupsong-config-data`（自定义域名 `data.vupsong.com`）：

- **发布旧数据源**：`node scripts/publish.mjs`（加 `--dry-run` 预览、`--pages` 发布到 Pages 备用）；如需切回旧数据源，可保留 `VITE_DATA_BASE_URL` 指向原静态数据源。
- **站点侧拉取顺序**：`VITE_DATA_BASE_URL` 数据源 → 同源仓库文件（`public/streamers/example` 兜底）→「没有找到主播」。
- 仓库内 `public/streamers/` 仅保留 `example` 作为兜底示例，不迁入数据库。
