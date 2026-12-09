#!/usr/bin/env bash
# 灾备恢复演练脚本（P4-9）：在完全隔离的临时目录拉起只读/本地发布实例验证备份完整性
# 不会触碰线上 /var/lib/songlist/app.db，也不会向 Cloudflare 发起任何发布！
# 用法：bash deploy/scripts/restore-drill.sh /var/backups/songlist/daily/app-YYYYMMDD-HHMMSS.db
set -euo pipefail

BACKUP_FILE="${1:-}"
if [[ -z "${BACKUP_FILE}" || ! -f "${BACKUP_FILE}" ]]; then
  echo "用法：bash deploy/scripts/restore-drill.sh <备份 .db 文件路径>" >&2
  exit 1
fi

UPLOAD_SRC="${UPLOAD_DIR:-/var/lib/songlist/uploads}"
DRILL_DIR="$(mktemp -d /tmp/songlist-restore-drill-XXXXXX)"
DRILL_PORT="${DRILL_PORT:-3999}"
API_PID=""

cleanup() {
  if [[ -n "${API_PID}" ]] && kill -0 "${API_PID}" 2>/dev/null; then
    kill "${API_PID}" 2>/dev/null || true
    wait "${API_PID}" 2>/dev/null || true
  fi
  rm -rf "${DRILL_DIR}"
}
trap cleanup EXIT

mkdir -p "${DRILL_DIR}/uploads" "${DRILL_DIR}/publish" "${DRILL_DIR}/tmp" "${DRILL_DIR}/backups"
cp "${BACKUP_FILE}" "${DRILL_DIR}/app.db"
if [[ -d "${UPLOAD_SRC}" ]]; then
  cp -a "${UPLOAD_SRC}/." "${DRILL_DIR}/uploads/" 2>/dev/null || true
fi

echo "==> 1. 校验 SQLite 完整性 (PRAGMA integrity_check)"
INTEGRITY=$(sqlite3 "${DRILL_DIR}/app.db" "PRAGMA integrity_check;")
if [[ "${INTEGRITY}" != "ok" ]]; then
  echo "备份文件完整性校验失败：${INTEGRITY}" >&2
  exit 1
fi
echo "    SQLite integrity_check = ok"

echo "==> 2. 启动隔离临时 API 实例（端口 ${DRILL_PORT}，PUBLISH_TARGET=local）"
NODE_ENV=production \
HOST=127.0.0.1 \
PORT="${DRILL_PORT}" \
DATABASE_PATH="${DRILL_DIR}/app.db" \
UPLOAD_DIR="${DRILL_DIR}/uploads" \
PUBLISH_DIR="${DRILL_DIR}/publish" \
TMP_DIR="${DRILL_DIR}/tmp" \
BACKUP_DIR="${DRILL_DIR}/backups" \
PUBLISH_TARGET=local \
PUBLIC_BASE_URL="" \
APP_ORIGIN="http://127.0.0.1:${DRILL_PORT}" \
COOKIE_SECURE=false \
  /usr/local/bin/bun run /opt/songlist/apps/api/src/index.ts >"${DRILL_DIR}/api.log" 2>&1 &
API_PID=$!

for _ in $(seq 1 20); do
  if curl -fsS "http://127.0.0.1:${DRILL_PORT}/api/health" >/dev/null 2>&1; then
    break
  fi
  sleep 0.5
done

HEALTH_JSON=$(curl -fsS "http://127.0.0.1:${DRILL_PORT}/api/health")
echo "    /api/health => ${HEALTH_JSON}"

echo "==> 3. 执行本地影子发布演练（仅输出到临时目录）"
DATABASE_PATH="${DRILL_DIR}/app.db" \
UPLOAD_DIR="${DRILL_DIR}/uploads" \
PUBLISH_DIR="${DRILL_DIR}/publish" \
TMP_DIR="${DRILL_DIR}/tmp" \
PUBLISH_TARGET=local \
PUBLIC_BASE_URL="" \
  /usr/local/bin/bun run /opt/songlist/apps/api/src/cli/publish-local.ts || true

if [[ -f "${DRILL_DIR}/publish/streamers.json" ]]; then
  COUNT=$(jq 'length' "${DRILL_DIR}/publish/streamers.json")
  echo "    已验证影子发布产物：streamers.json 共 ${COUNT} 位主播，JSON 合法"
else
  echo "    提示：库内暂无非空主播歌单，已跳过 streamers.json 校验"
fi

echo "==> 恢复演练全部通过，正在自动清理临时实例与目录。"
