import type { AuditAction } from '@songlist/shared'
import type { AppDb, AppTx } from '../../db/client'
import { auditLogs } from '../../db/schema'
import { nowIso } from '../../lib/time'

export interface AuditEntry {
  actorId: number | null
  actorRole: 'user' | 'admin' | 'system'
  action: AuditAction
  targetType?: 'account' | 'streamer' | 'song' | 'backup' | 'publish'
  targetId?: string
  detail?: Record<string, unknown>
  ip?: string | null
}

/**
 * 写入审计日志（严格限定 6 类关键/安全事件：login_failed / password_changed /
 * account_changed / import_replaced / published / restored）。
 */
export function insertAudit(dbOrTx: AppDb | AppTx, entry: AuditEntry): void {
  dbOrTx
    .insert(auditLogs)
    .values({
      actorId: entry.actorId,
      actorRole: entry.actorRole,
      action: entry.action,
      targetType: entry.targetType ?? null,
      targetId: entry.targetId ?? null,
      detail: entry.detail ? JSON.stringify(entry.detail) : null,
      ip: entry.ip ?? null,
      createdAt: nowIso(),
    })
    .run()
}
