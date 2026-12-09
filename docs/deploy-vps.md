# 生产部署与运维手册（Debian 13 · 方案 B）

本文档对应 **方案 B**：
- **观众端静态站**与**公开数据源 Worker**（`vupsong-config-data` → `https://data.vupsong.com`）继续留在 **Cloudflare**；
- **管理后台 SPA + 后端 API（Bun + Elysia + SQLite）**部署在 Debian 13 VPS 上，通过独立子域 `https://admin.vupsong.com` 访问；
- 主播/管理员在后台点击「发布」时，由 `CfWorkerTarget` 先原子落盘 `/var/lib/songlist/publish`，再通过 Cloudflare Workers Static Assets Direct Upload API 整包原子推送到 `vupsong-config-data`。

> 安全原则：**绝不在 1C1G VPS 上执行前端 Vite 构建**（本机 `bun run build:admin` 后同步 `dist`）；**绝不把真实服务器密码或 `CF_API_TOKEN` 提交进 Git**。

---

## 1. 首次登录 VPS 与配置 SSH 密钥（强烈建议先做）

新购服务器建议第一时间切到 SSH 密钥登录并修改初始密码：

```bash
# 1) 若本机还没有 SSH 密钥，先生成一把 Ed25519 密钥
ssh-keygen -t ed25519 -C "songlist-ops"

# 2) 把公钥拷贝到 VPS（首次需输入 VPS 初始密码）
ssh-copy-id root@<你的VPS_IP>

# 3) 验证免密登录成功后再修改 root 密码（或创建运维账号）
ssh root@<你的VPS_IP>
passwd
```

---

## 2. 服务器初始化（Debian 13）

将仓库里的初始化脚本传到服务器并执行（幂等，可重复执行）：

```bash
scp deploy/scripts/server-init.sh root@<你的VPS_IP>:/tmp/server-init.sh
ssh root@<你的VPS_IP> "bash /tmp/server-init.sh && rm -f /tmp/server-init.sh"
```

脚本会自动完成：
1. 安装 `nginx`、`certbot`、`python3-certbot-nginx`、`ufw`、`fail2ban`、`rsync`、`sqlite3`、`jq`、`Bun`（`/usr/local/bin/bun`）。
2. 创建非特权系统用户 `songlist` 与数据目录 `/opt/songlist`、`/var/lib/songlist/{uploads,publish,tmp}`、`/var/backups/songlist/{daily,monthly}`、`/var/www/songlist-admin`、`/etc/songlist`。
3. 1C1G 内存自动创建 1GB `/swapfile`（`vm.swappiness=20`），防图片转码峰值 OOM。
4. 配置 UFW 防火墙（仅放行 22 / 80 / 443）与 fail2ban SSH 防暴力破解。
5. 若已检测到 `/root/.ssh/authorized_keys`，自动禁用 SSH 密码登录，改为仅公钥认证。

---

## 3. 配置生产环境变量 `/etc/songlist/api.env`

在 VPS 上创建 `/etc/songlist/api.env`（模板见 [deploy/env/api.env.example](../deploy/env/api.env.example)）：

```bash
cat > /etc/songlist/api.env <<'EOF'
NODE_ENV=production
HOST=127.0.0.1
PORT=3000

DATABASE_PATH=/var/lib/songlist/app.db
UPLOAD_DIR=/var/lib/songlist/uploads
PUBLISH_DIR=/var/lib/songlist/publish
TMP_DIR=/var/lib/songlist/tmp
BACKUP_DIR=/var/backups/songlist

PUBLISH_TARGET=cf
PUBLIC_BASE_URL=https://data.vupsong.com
APP_ORIGIN=https://admin.vupsong.com
COOKIE_SECURE=true
TRUST_PROXY=false

MAX_IMAGE_MB=5
MAX_EXCEL_MB=5
MAX_EXCEL_ROWS=10000
MAX_STREAMER_UPLOAD_MB=100
SESSION_TTL_DAYS=7

CF_ACCOUNT_ID=<填入你的32位CF账户ID>
CF_API_TOKEN=<填入你的最小权限CF_API_TOKEN>
CF_DATA_WORKER=vupsong-config-data

LOG_LEVEL=info
EOF

chown root:songlist /etc/songlist/api.env
chmod 640 /etc/songlist/api.env
```

---

## 4. 首次发布代码与启动后端服务

在本机（Git Bash / WSL / macOS / Linux）执行发布脚本：

```bash
VPS_HOST=<你的VPS_IP> VPS_USER=root bash deploy/scripts/deploy-release.sh
```

脚本会自动：
1. 在本机执行 `bun run build:admin`；
2. `rsync` 推送 `apps/admin/dist/` → `/var/www/songlist-admin/`；
3. `rsync` 推送后端与共享源码 → `/opt/songlist/`（自动排除 `.env`、`prompt.md`、`data*`、`node_modules`）；
4. 在 VPS 上安装生产依赖、执行 `bun run db:migrate`、安装并重启 `songlist-api.service` 与 `songlist-backup.timer`；
5. 自动请求 `http://127.0.0.1:3000/api/health` 确认服务正常。

---

## 5. 申请 HTTPS 证书并启用 Nginx（`admin.vupsong.com`）

确认 Cloudflare DNS 中 `admin` 的 **A 记录**已指向 VPS IP 且代理状态为 **仅 DNS（灰云）**：

```bash
ssh root@<你的VPS_IP> bash -s <<'EOF'
set -euo pipefail

# 1) 临时开启 80 端口 ACME 验证通道申请 Let's Encrypt 证书
cat > /etc/nginx/sites-available/admin.vupsong.com.conf <<'NGX'
server {
  listen 80;
  listen [::]:80;
  server_name admin.vupsong.com;
  location /.well-known/acme-challenge/ { root /var/www/certbot; }
  location / { return 200 'ok'; }
}
NGX
ln -sf /etc/nginx/sites-available/admin.vupsong.com.conf /etc/nginx/sites-enabled/admin.vupsong.com.conf
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx

certbot certonly --webroot -w /var/www/certbot -d admin.vupsong.com --non-interactive --agree-tos --register-unsafely-without-email

# 2) 切换为完整生产 HTTPS 配置（含安全响应头与 /api 反代）
cp /opt/songlist/deploy/nginx/admin.vupsong.com.conf /etc/nginx/sites-available/admin.vupsong.com.conf
nginx -t && systemctl reload nginx
EOF
```

验证外网 HTTPS 访问：

```bash
curl -fsS https://admin.vupsong.com/api/health
```

---

## 6. 创建首个管理员账号与迁移历史主播

```bash
# 1) 在 VPS 上引导首个管理员（把 UID 与强密码替换为实际值）
ssh root@<你的VPS_IP> "su -s /bin/bash songlist -c 'cd /opt/songlist && set -a && source /etc/songlist/api.env && set +a && /usr/local/bin/bun run cli:create-admin --uid <管理员UID> --password \"<强密码>\"'"
```

2. 打开 `https://admin.vupsong.com`，使用 `admin`（或管理员 UID）登录，按提示完成首登改密。
3. 如需把本地 `data-local/streamers` 的 22 位历史主播迁入生产库：
   - 先用 `rsync` 将 `data-local/streamers/` 与 `public/bg/` 传到服务器临时目录（如 `/tmp/migrate-src`）；
   - 运行 `bun scripts/migrate-local.ts --prepare --source /tmp/migrate-src/streamers` 核对主播 id 与 UID；
   - 在后台「账号管理」逐个核对并「新建主播」；
   - 运行 `bun scripts/migrate-local.ts --apply --source /tmp/migrate-src/streamers --public /tmp/migrate-src/public`；
   - 在后台点击「发布全部」，验证 `https://data.vupsong.com/streamers.json` 与观众端页面完全一致后删除临时目录。

---

## 7. 备份、监控与季度恢复演练

- **每日自动备份**：`songlist-backup.timer` 每日 03:30 自动调用 `deploy/scripts/backup-daily.sh`，生成 `600` 权限的一致性 SQLite 快照到 `/var/backups/songlist/daily/`（保留 7 天 + 每月 1 号留存至 `monthly/`）。查看定时状态：`systemctl list-timers songlist-backup.timer`。
- **轻量监控告警**：可在 root crontab 配置每 15 分钟跑一次巡检脚本（支持 Webhook 推送）：
  ```cron
  */15 * * * * ALERT_WEBHOOK_URL="https://..." /opt/songlist/deploy/scripts/healthcheck-alert.sh
  ```
- **外部 Uptime 监控**：建议在 UptimeRobot / BetterStack 添加 3 条 HTTPS 探针：
  1. 观众端首页（如 `https://vupsong.com/`）
  2. 管理后台健康检查（`https://admin.vupsong.com/api/health`）
  3. 公开数据源清单（`https://data.vupsong.com/streamers.json`）
- **恢复演练（不影响线上）**：
  ```bash
  bash /opt/songlist/deploy/scripts/restore-drill.sh /var/backups/songlist/daily/app-YYYYMMDD-HHMMSS.db
  ```
- **常用运维排查命令**：
  ```bash
  journalctl -u songlist-api -n 100 --no-pager   # 查看 API 日志
  systemctl status songlist-api                  # 查看服务状态与内存占用
  fail2ban-client status sshd                    # 查看 SSH 封禁状态
  ```
