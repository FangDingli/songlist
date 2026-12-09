#!/usr/bin/env bash
# 每日灾备脚本（P4-6）：由 songlist-backup.timer 每日调用
# - 使用 Bun + SQLite VACUUM INTO 生成一致性单文件备份（权限 600）
# - 保留近 7 日每日备份；每月 1 号额外留存月度长期备份
# - 若配置了 BACKUP_REMOTE_TARGET（如 backup@aliyun:/backup/songlist），自动 rsync 异地同步（绝不同步密钥）
set -euo pipefail

BACKUP_ROOT="${BACKUP_DIR:-/var/backups/songlist}"
UPLOAD_ROOT="${UPLOAD_DIR:-/var/lib/songlist/uploads}"
DAILY_DIR="${BACKUP_ROOT}/daily"
MONTHLY_DIR="${BACKUP_ROOT}/monthly"

mkdir -p "${DAILY_DIR}" "${MONTHLY_DIR}"

# 1) 执行一致性数据库快照
/usr/local/bin/bun run /opt/songlist/apps/api/src/cli/backup.ts

# 确保所有备份文件权限严格为 600
chmod 600 "${DAILY_DIR}"/app-*.db 2>/dev/null || true

# 2) 每月 1 号复制最新快照到 monthly/ 长期留存
if [[ "$(date +%d)" == "01" ]]; then
  LATEST_DB="$(ls -1t "${DAILY_DIR}"/app-*.db 2>/dev/null | head -n 1 || true)"
  if [[ -n "${LATEST_DB}" ]]; then
    MONTH_TAG="$(date +%Y%m)"
    cp -p "${LATEST_DB}" "${MONTHLY_DIR}/app-${MONTH_TAG}.db"
    chmod 600 "${MONTHLY_DIR}/app-${MONTH_TAG}.db"
  fi
fi

# 3) 清理 7 天前的每日快照
find "${DAILY_DIR}" -maxdepth 1 -name 'app-*.db' -type f -mtime +7 -delete

# 4) 可选：异地同步（仅同步 DB 备份与原图目录，绝不包含 /etc/songlist/api.env）
if [[ -n "${BACKUP_REMOTE_TARGET:-}" ]]; then
  rsync -a --delete "${UPLOAD_ROOT}/" "${BACKUP_REMOTE_TARGET}/uploads/"
  rsync -a "${BACKUP_ROOT}/" "${BACKUP_REMOTE_TARGET}/db/"
fi

echo "backup-daily completed at $(date -u +%Y-%m-%dT%H:%M:%SZ)"
