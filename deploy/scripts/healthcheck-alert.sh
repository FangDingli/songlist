#!/usr/bin/env bash
# 轻量巡检与告警脚本（P4-7）：检查 API 健康、数据源可用性、磁盘水位（>80%）与备份新鲜度
# 可通过 cron 每 15 分钟执行：*/15 * * * * /opt/songlist/deploy/scripts/healthcheck-alert.sh
# 可选环境变量：ALERT_WEBHOOK_URL（飞书/钉钉/Discord/通用 JSON Webhook）
set -euo pipefail

API_HEALTH_URL="${API_HEALTH_URL:-https://admin.vupsong.com/api/health}"
DATA_MANIFEST_URL="${DATA_MANIFEST_URL:-https://data.vupsong.com/streamers.json}"
BACKUP_DAILY_DIR="${BACKUP_DAILY_DIR:-/var/backups/songlist/daily}"
DISK_WARN_PCT="${DISK_WARN_PCT:-80}"
BACKUP_MAX_AGE_HOURS="${BACKUP_MAX_AGE_HOURS:-30}"

ISSUES=()

# 1) 检查管理后台 API /api/health
if ! curl -fsS --max-time 10 "${API_HEALTH_URL}" | grep -q '"ok":true'; then
  ISSUES+=("API 健康检查失败: ${API_HEALTH_URL}")
fi

# 2) 检查 Cloudflare 公开数据源 streamers.json
if ! curl -fsS --max-time 10 "${DATA_MANIFEST_URL}" | jq -e 'type == "array"' >/dev/null 2>&1; then
  ISSUES+=("公开数据源异常: ${DATA_MANIFEST_URL}")
fi

# 3) 检查根分区磁盘占用是否超过阈值
DISK_PCT=$(df -P /var/lib/songlist 2>/dev/null | awk 'NR==2 { gsub(/%/, "", $5); print $5 }')
if [[ -n "${DISK_PCT}" && "${DISK_PCT}" -ge "${DISK_WARN_PCT}" ]]; then
  ISSUES+=("磁盘使用率偏高: ${DISK_PCT}% (阈值 ${DISK_WARN_PCT}%)")
fi

# 4) 检查每日 SQLite 备份是否超期（存在目录时检查）
if [[ -d "${BACKUP_DAILY_DIR}" ]]; then
  LATEST_DB="$(ls -1t "${BACKUP_DAILY_DIR}"/app-*.db 2>/dev/null | head -n 1 || true)"
  if [[ -z "${LATEST_DB}" ]]; then
    ISSUES+=("未找到任何每日数据库备份文件: ${BACKUP_DAILY_DIR}")
  else
    FILE_MTIME=$(stat -c %Y "${LATEST_DB}")
    NOW_EPOCH=$(date +%s)
    AGE_HOURS=$(( (NOW_EPOCH - FILE_MTIME) / 3600 ))
    if [[ "${AGE_HOURS}" -gt "${BACKUP_MAX_AGE_HOURS}" ]]; then
      ISSUES+=("最新数据库备份已超过 ${AGE_HOURS} 小时未更新: $(basename "${LATEST_DB}")")
    fi
  fi
fi

if [[ "${#ISSUES[@]}" -eq 0 ]]; then
  exit 0
fi

MSG="[songlist-alert $(hostname)] 检测到 ${#ISSUES[@]} 项异常："$'\n'
for item in "${ISSUES[@]}"; do
  MSG+="- ${item}"$'\n'
done

echo "${MSG}" >&2

if [[ -n "${ALERT_WEBHOOK_URL:-}" ]]; then
  PAYLOAD=$(jq -nc --arg text "${MSG}" '{ text: $text, content: $text }')
  curl -fsS --max-time 10 -H 'Content-Type: application/json' -d "${PAYLOAD}" "${ALERT_WEBHOOK_URL}" >/dev/null || true
fi

exit 1
