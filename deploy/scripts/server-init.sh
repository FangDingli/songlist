#!/usr/bin/env bash
# Debian 13 (trixie) 首次初始化脚本（P4-1 / P4-8）
# 以 root 运行：bash deploy/scripts/server-init.sh
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "请以 root 权限执行本脚本" >&2
  exit 1
fi

echo "==> 1. 安装基础软件包（Nginx / Certbot / UFW / Fail2ban / 工具）"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y --no-install-recommends \
  ca-certificates curl unzip rsync jq sqlite3 \
  nginx certbot python3-certbot-nginx \
  ufw fail2ban

echo "==> 2. 安装 Bun 到 /usr/local/bin/bun"
if [[ ! -x /usr/local/bin/bun ]]; then
  export BUN_INSTALL=/usr/local
  curl -fsSL https://bun.sh/install | bash
fi
/usr/local/bin/bun --version

echo "==> 3. 创建系统运行用户 songlist 与数据目录"
if ! id -u songlist >/dev/null 2>&1; then
  useradd --system --no-create-home --shell /usr/sbin/nologin songlist
fi

mkdir -p \
  /opt/songlist \
  /var/lib/songlist/uploads \
  /var/lib/songlist/publish \
  /var/lib/songlist/tmp \
  /var/backups/songlist/daily \
  /var/backups/songlist/monthly \
  /var/www/songlist-admin \
  /var/www/certbot \
  /etc/songlist

chown -R songlist:songlist /opt/songlist /var/lib/songlist /var/backups/songlist
chown -R root:songlist /etc/songlist
chmod 750 /etc/songlist
chmod 755 /var/www/songlist-admin /var/www/certbot

echo "==> 4. 若为 1C1G 小内存且无 swap，自动创建 1GB swapfile 防止 OOM"
MEM_MB=$(awk '/MemTotal/ { printf "%d", $2 / 1024 }' /proc/meminfo)
if [[ "${MEM_MB}" -le 1200 ]] && ! swapon --show | grep -q '/swapfile'; then
  if [[ ! -f /swapfile ]]; then
    fallocate -l 1G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=1024
    chmod 600 /swapfile
    mkswap /swapfile
  fi
  swapon /swapfile
  if ! grep -q '^/swapfile ' /etc/fstab; then
    echo '/swapfile none swap sw 0 0' >> /etc/fstab
  fi
  sysctl -w vm.swappiness=20 >/dev/null
  echo 'vm.swappiness=20' > /etc/sysctl.d/99-songlist-swap.conf
fi

echo "==> 5. 配置 UFW 防火墙（仅放行 22 / 80 / 443）"
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp comment 'SSH'
ufw allow 80/tcp comment 'HTTP (ACME & HTTPS redirect)'
ufw allow 443/tcp comment 'HTTPS'
ufw --force enable

echo "==> 6. 配置 fail2ban 防 SSH 暴力破解"
cat > /etc/fail2ban/jail.d/sshd.local <<'EOF'
[sshd]
enabled = true
port = ssh
backend = systemd
maxretry = 5
findtime = 10m
bantime = 1h
EOF
systemctl enable --now fail2ban

echo "==> 7. 检查 SSH 密钥并按安全条件加固 sshd"
if [[ -s /root/.ssh/authorized_keys ]]; then
  cat > /etc/ssh/sshd_config.d/99-songlist-hardening.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
PubkeyAuthentication yes
EOF
  sshd -t && systemctl reload ssh || systemctl reload sshd || true
  echo "已检测到 SSH 公钥，已关闭密码登录并改为仅允许公钥登录。"
else
  echo "提示：尚未检测到 /root/.ssh/authorized_keys，暂未关闭密码登录！"
  echo "请在本机执行 ssh-copy-id 后重新运行本脚本，或手动关闭 PasswordAuthentication。"
fi

echo "==> 初始化完成！下一步："
echo "  1) 上传代码到 /opt/songlist 并上传后台产物到 /var/www/songlist-admin"
echo "  2) 配置 /etc/songlist/api.env（权限 600，属主 root:songlist）"
echo "  3) 运行 certbot --nginx -d admin.vupsong.com 申请证书后启用 deploy/nginx/admin.vupsong.com.conf"
echo "  4) 安装并启动 systemd 服务：songlist-api.service 与 songlist-backup.timer"
