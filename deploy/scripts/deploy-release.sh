#!/usr/bin/env bash
# 本地构建并发布到香港 VPS（严禁在 1C1G 服务器上跑前端 Vite 构建）
# 用法：VPS_HOST=38.147.188.229 VPS_USER=root bash deploy/scripts/deploy-release.sh
set -euo pipefail

VPS_HOST="${VPS_HOST:?请设置环境变量 VPS_HOST，如 38.147.188.229}"
VPS_USER="${VPS_USER:-root}"
SSH_PORT="${SSH_PORT:-22}"
SSH_TARGET="${VPS_USER}@${VPS_HOST}"
SSH_OPTS=(-p "${SSH_PORT}" -o StrictHostKeyChecking=accept-new)

echo "==> 1. 本地构建管理后台静态产物（apps/admin/dist）"
bun run build:admin

echo "==> 2. 同步管理后台静态产物至 /var/www/songlist-admin/"
rsync -avz --delete -e "ssh -p ${SSH_PORT}" \
  apps/admin/dist/ "${SSH_TARGET}:/var/www/songlist-admin/"

echo "==> 3. 同步后端源码与共享包至 /opt/songlist/"
rsync -avz --delete -e "ssh -p ${SSH_PORT}" \
  --exclude '.git' \
  --exclude 'node_modules' \
  --exclude '.bun-cache' \
  --exclude 'dist' \
  --exclude 'apps/admin/dist' \
  --exclude 'data' \
  --exclude 'data-local' \
  --exclude 'data-publish' \
  --exclude '.env' \
  --exclude '.env.*' \
  --exclude 'prompt.md' \
  ./ "${SSH_TARGET}:/opt/songlist/"

echo "==> 4. 在服务器端安装生产依赖、执行 DB 迁移并平滑重启 songlist-api"
ssh "${SSH_OPTS[@]}" "${SSH_TARGET}" bash -s <<'EOF'
set -euo pipefail
cd /opt/songlist
chown -R songlist:songlist /opt/songlist
chmod +x /opt/songlist/deploy/scripts/*.sh

# 安装后端运行依赖（锁文件严格一致）
su -s /bin/bash songlist -c 'cd /opt/songlist && /usr/local/bin/bun install --frozen-lockfile --production'

# 载入生产环境并执行 Drizzle 数据库迁移
set -a
source /etc/songlist/api.env
set +a
su -s /bin/bash songlist -c 'cd /opt/songlist && set -a && source /etc/songlist/api.env && set +a && /usr/local/bin/bun run db:migrate'

# 安装/刷新 systemd 单元并重启服务
cp /opt/songlist/deploy/systemd/songlist-api.service /etc/systemd/system/songlist-api.service
cp /opt/songlist/deploy/systemd/songlist-backup.service /etc/systemd/system/songlist-backup.service
cp /opt/songlist/deploy/systemd/songlist-backup.timer /etc/systemd/system/songlist-backup.timer
systemctl daemon-reload
systemctl enable --now songlist-api.service
systemctl restart songlist-api.service
systemctl enable --now songlist-backup.timer

sleep 2
curl -fsS http://127.0.0.1:3000/api/health
echo ""
EOF

echo "==> 发布完成！建议再验证外网健康检查：curl -fsS https://admin.vupsong.com/api/health"
