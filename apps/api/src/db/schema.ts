import { desc, sql } from 'drizzle-orm'
import { check, index, integer, primaryKey, sqliteTable, text, unique, uniqueIndex } from 'drizzle-orm/sqlite-core'

// ------------------------------------------------------------
// accounts（登录账号：UID + 密码，只禁用不硬删）
// ------------------------------------------------------------
export const accounts = sqliteTable(
  'accounts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    uid: text('uid').notNull().unique(),
    role: text('role').notNull().default('user'),
    passwordHash: text('password_hash').notNull(),
    mustChangePassword: integer('must_change_password').notNull().default(1),
    status: text('status').notNull().default('active'),
    lastLoginAt: text('last_login_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull()
  },
  t => [
    check('chk_accounts_role', sql`${t.role} IN ('user', 'admin')`),
    check('chk_accounts_must_change_password', sql`${t.mustChangePassword} IN (0, 1)`),
    check('chk_accounts_status', sql`${t.status} IN ('active', 'disabled')`),
    check('chk_accounts_uid_len', sql`length(${t.uid}) BETWEEN 1 AND 20`),
    index('idx_accounts_role').on(t.role)
  ]
)

// ------------------------------------------------------------
// streamers（主播配置与发布版本标记；uid/liveUrl/bg 由发布时派生）
// ------------------------------------------------------------
export const streamers = sqliteTable(
  'streamers',
  {
    id: text('id').primaryKey(),
    accountId: integer('account_id')
      .notNull()
      .unique()
      .references(() => accounts.id, { onDelete: 'restrict' }),
    displayOrder: integer('display_order'),
    title: text('title').notNull().default(''),
    subtitle: text('subtitle'),
    avatar: text('avatar'),
    avatarManual: integer('avatar_manual').notNull().default(0),
    avatarLinkTarget: text('avatar_link_target').notNull().default('live'),
    mobileCols: integer('mobile_cols').notNull().default(1),
    orderTemplate: text('order_template'),
    emptyFieldText: text('empty_field_text'),
    liveroomId: text('liveroom_id'),
    favicon: text('favicon'),
    theme: text('theme'),
    themeForced: integer('theme_forced').notNull().default(0),
    songsUpdatedAt: text('songs_updated_at'),
    dataRev: integer('data_rev').notNull().default(0),
    publishedRev: integer('published_rev').notNull().default(0),
    publishedConfigJson: text('published_config_json'),
    lastPublishedAt: text('last_published_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull()
  },
  t => [
    check('chk_streamers_id_len', sql`length(${t.id}) BETWEEN 1 AND 32`),
    check('chk_streamers_id_lower', sql`${t.id} = lower(${t.id})`),
    check('chk_streamers_avatar_manual', sql`${t.avatarManual} IN (0, 1)`),
    check('chk_streamers_avatar_link_target', sql`${t.avatarLinkTarget} IN ('live', 'profile')`),
    check('chk_streamers_mobile_cols', sql`${t.mobileCols} IN (1, 2)`),
    check('chk_streamers_theme_forced', sql`${t.themeForced} IN (0, 1)`),
    check('chk_streamers_rev', sql`${t.publishedRev} <= ${t.dataRev}`),
    index('idx_streamers_order').on(t.displayOrder, t.id)
  ]
)

// ------------------------------------------------------------
// songs（歌曲行，软删）
// ------------------------------------------------------------
export const songs = sqliteTable(
  'songs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    streamerId: text('streamer_id')
      .notNull()
      .references(() => streamers.id, { onDelete: 'restrict' }),
    position: integer('position').notNull().default(0),
    title: text('title').notNull(),
    normalizedTitle: text('normalized_title').notNull(),
    singer: text('singer').notNull().default(''),
    lang: text('lang').notNull().default(''),
    genre: text('genre').notNull().default(''),
    sc: text('sc'),
    paid: text('paid'),
    remark: text('remark'),
    video: text('video'),
    source: text('source').notNull().default('manual'),
    fieldProvenance: text('field_provenance').notNull().default('{}'),
    deletedAt: text('deleted_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull()
  },
  t => [
    check('chk_songs_title_nonempty', sql`length(trim(${t.title})) > 0`),
    check('chk_songs_source', sql`${t.source} IN ('manual', 'excel', 'starlwr', '2some', 'suki')`),
    index('idx_songs_streamer_pos')
      .on(t.streamerId, t.position, t.id)
      .where(sql`${t.deletedAt} IS NULL`),
    index('idx_songs_streamer_title')
      .on(t.streamerId, t.normalizedTitle)
      .where(sql`${t.deletedAt} IS NULL`),
    index('idx_songs_streamer_deleted').on(t.streamerId, t.deletedAt)
  ]
)

// ------------------------------------------------------------
// song_backups（发布前歌曲快照，每主播保留最近 2 条）
// ------------------------------------------------------------
export const songBackups = sqliteTable(
  'song_backups',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    streamerId: text('streamer_id')
      .notNull()
      .references(() => streamers.id, { onDelete: 'cascade' }),
    createdAt: text('created_at').notNull(),
    songsJson: text('songs_json').notNull(),
    hash: text('hash').notNull(),
    songCount: integer('song_count').notNull(),
    formatVersion: integer('format_version').notNull().default(1)
  },
  t => [
    check('chk_song_backups_count', sql`${t.songCount} >= 0`),
    unique('uq_song_backups_streamer_hash').on(t.streamerId, t.hash),
    index('idx_song_backups_streamer').on(t.streamerId, desc(t.createdAt), desc(t.id))
  ]
)

// ------------------------------------------------------------
// sessions（登录会话与绑定 CSRF 令牌）
// ------------------------------------------------------------
export const sessions = sqliteTable(
  'sessions',
  {
    tokenHash: text('token_hash').primaryKey(),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    csrfToken: text('csrf_token').notNull(),
    expiresAt: text('expires_at').notNull(),
    createdAt: text('created_at').notNull(),
    lastSeenAt: text('last_seen_at'),
    ip: text('ip'),
    userAgent: text('user_agent'),
    revokedAt: text('revoked_at')
  },
  t => [index('idx_sessions_account').on(t.accountId), index('idx_sessions_expires').on(t.expiresAt)]
)

// ------------------------------------------------------------
// audit_logs（仅记录 6 类关键/安全事件）
// ------------------------------------------------------------
export const auditLogs = sqliteTable(
  'audit_logs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    actorId: integer('actor_id').references(() => accounts.id, { onDelete: 'set null' }),
    actorRole: text('actor_role').notNull(),
    action: text('action').notNull(),
    targetType: text('target_type'),
    targetId: text('target_id'),
    detail: text('detail'),
    ip: text('ip'),
    createdAt: text('created_at').notNull()
  },
  t => [
    check('chk_audit_actor_role', sql`${t.actorRole} IN ('user', 'admin', 'system')`),
    check(
      'chk_audit_action',
      sql`${t.action} IN ('login_failed', 'password_changed', 'account_changed', 'import_replaced', 'published', 'restored')`
    ),
    index('idx_audit_created').on(desc(t.createdAt)),
    index('idx_audit_action').on(t.action, desc(t.createdAt))
  ]
)

// ------------------------------------------------------------
// streamer_aliases（中文别名，全局唯一）
// ------------------------------------------------------------
export const streamerAliases = sqliteTable(
  'streamer_aliases',
  {
    aliasNorm: text('alias_norm').primaryKey(),
    aliasDisplay: text('alias_display').notNull(),
    streamerId: text('streamer_id')
      .notNull()
      .references(() => streamers.id, { onDelete: 'cascade' }),
    createdAt: text('created_at').notNull()
  },
  t => [index('idx_aliases_streamer').on(t.streamerId)]
)

// ------------------------------------------------------------
// import_sources（starlwr / 2some 外部导入来源配置）
// ------------------------------------------------------------
export const importSources = sqliteTable(
  'import_sources',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    streamerId: text('streamer_id')
      .notNull()
      .references(() => streamers.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    label: text('label').notNull(),
    config: text('config').notNull(),
    lastSyncAt: text('last_sync_at'),
    lastStatus: text('last_status'),
    lastError: text('last_error'),
    enabled: integer('enabled').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull()
  },
  t => [
    check('chk_import_sources_type', sql`${t.type} IN ('starlwr', '2some', 'suki')`),
    check('chk_import_sources_last_status', sql`${t.lastStatus} IS NULL OR ${t.lastStatus} IN ('ok', 'error')`),
    check('chk_import_sources_enabled', sql`${t.enabled} IN (0, 1)`),
    unique('uq_import_sources_streamer_type').on(t.streamerId, t.type)
  ]
)

// ------------------------------------------------------------
// import_batches（导入批次，仅预览与应用状态，不承担回滚）
// ------------------------------------------------------------
export const importBatches = sqliteTable(
  'import_batches',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    streamerId: text('streamer_id')
      .notNull()
      .references(() => streamers.id, { onDelete: 'cascade' }),
    sourceType: text('source_type').notNull(),
    sourceId: integer('source_id').references(() => importSources.id, { onDelete: 'set null' }),
    mode: text('mode').notNull(),
    operatorId: integer('operator_id').references(() => accounts.id, { onDelete: 'set null' }),
    status: text('status').notNull(),
    stats: text('stats'),
    configPatch: text('config_patch'),
    warnings: text('warnings'),
    createdAt: text('created_at').notNull(),
    appliedAt: text('applied_at'),
    expiresAt: text('expires_at')
  },
  t => [
    check('chk_import_batches_source_type', sql`${t.sourceType} IN ('excel', 'starlwr', '2some', 'suki')`),
    check('chk_import_batches_mode', sql`${t.mode} IN ('append', 'replace')`),
    check('chk_import_batches_status', sql`${t.status} IN ('parsed', 'previewed', 'applied', 'cancelled', 'expired')`),
    index('idx_import_batches_streamer').on(t.streamerId, desc(t.createdAt)),
    index('idx_import_batches_expires').on(t.expiresAt)
  ]
)

// ------------------------------------------------------------
// import_staging（导入预览期暂存行）
// ------------------------------------------------------------
export const importStaging = sqliteTable(
  'import_staging',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    batchId: integer('batch_id')
      .notNull()
      .references(() => importBatches.id, { onDelete: 'cascade' }),
    rowNo: integer('row_no').notNull(),
    raw: text('raw').notNull(),
    normalizedTitle: text('normalized_title').notNull(),
    decision: text('decision').notNull().default('pending'),
    matchedSongId: integer('matched_song_id').references(() => songs.id, { onDelete: 'set null' }),
    matchedSongIds: text('matched_song_ids'),
    overrides: text('overrides'),
    suggestions: text('suggestions')
  },
  t => [
    check('chk_import_staging_decision', sql`${t.decision} IN ('pending', 'skip', 'add_anyway', 'reuse', 'force_new')`),
    unique('uq_import_staging_batch_row').on(t.batchId, t.rowNo),
    index('idx_import_staging_batch').on(t.batchId, t.rowNo)
  ]
)

// ------------------------------------------------------------
// background_images（背景图原图与优化图缓存记录）
// ------------------------------------------------------------
export const backgroundImages = sqliteTable(
  'background_images',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    streamerId: text('streamer_id')
      .notNull()
      .references(() => streamers.id, { onDelete: 'cascade' }),
    slot: text('slot').notNull().default('both'),
    originalPath: text('original_path').notNull(),
    mobilePath: text('mobile_path').notNull(),
    desktopPath: text('desktop_path').notNull(),
    hash: text('hash').notNull(),
    mime: text('mime').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    bytes: integer('bytes').notNull(),
    optimizedBytes: integer('optimized_bytes'),
    status: text('status').notNull().default('active'),
    createdAt: text('created_at').notNull(),
    replacedAt: text('replaced_at')
  },
  t => [
    check('chk_background_width', sql`${t.width} > 0`),
    check('chk_background_height', sql`${t.height} > 0`),
    check('chk_background_bytes', sql`${t.bytes} >= 0`),
    check('chk_background_status', sql`${t.status} IN ('active', 'archived')`),
    check('chk_background_slot', sql`${t.slot} IN ('both', 'desktop', 'mobile')`),
    uniqueIndex('uq_background_active')
      .on(t.streamerId, t.slot)
      .where(sql`${t.status} = 'active'`),
    index('idx_background_streamer').on(t.streamerId, t.status, desc(t.createdAt))
  ]
)

// ------------------------------------------------------------
// announcements（系统公告，管理员维护并发布，全员登录可见）
// ------------------------------------------------------------
export const announcements = sqliteTable(
  'announcements',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    title: text('title').notNull(),
    content: text('content').notNull(),
    level: text('level').notNull().default('info'),
    pinned: integer('pinned').notNull().default(0),
    status: text('status').notNull().default('draft'),
    authorId: integer('author_id').references(() => accounts.id, { onDelete: 'set null' }),
    publishedAt: text('published_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull()
  },
  t => [
    check('chk_announcements_title_nonempty', sql`length(trim(${t.title})) > 0`),
    check('chk_announcements_content_nonempty', sql`length(trim(${t.content})) > 0`),
    check('chk_announcements_level', sql`${t.level} IN ('info', 'warning', 'success')`),
    check('chk_announcements_pinned', sql`${t.pinned} IN (0, 1)`),
    check('chk_announcements_status', sql`${t.status} IN ('draft', 'published')`),
    index('idx_announcements_status_pub').on(t.status, desc(t.pinned), desc(t.publishedAt), desc(t.id))
  ]
)

// ------------------------------------------------------------
// announcement_reads（公告已读记录，跨设备持久记录）
// ------------------------------------------------------------
export const announcementReads = sqliteTable(
  'announcement_reads',
  {
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    announcementId: integer('announcement_id')
      .notNull()
      .references(() => announcements.id, { onDelete: 'cascade' }),
    readAt: text('read_at').notNull()
  },
  t => [
    primaryKey({ columns: [t.accountId, t.announcementId] }),
    index('idx_announcement_reads_account').on(t.accountId)
  ]
)

export const schema = {
  accounts,
  streamers,
  songs,
  songBackups,
  sessions,
  auditLogs,
  streamerAliases,
  importSources,
  importBatches,
  importStaging,
  backgroundImages,
  announcements,
  announcementReads
}

export type AccountRow = typeof accounts.$inferSelect
export type StreamerRow = typeof streamers.$inferSelect
export type SongRow = typeof songs.$inferSelect
export type SongBackupRow = typeof songBackups.$inferSelect
export type SessionRow = typeof sessions.$inferSelect
export type AuditLogRow = typeof auditLogs.$inferSelect
export type StreamerAliasRow = typeof streamerAliases.$inferSelect
export type ImportSourceRow = typeof importSources.$inferSelect
export type ImportBatchRow = typeof importBatches.$inferSelect
export type ImportStagingRow = typeof importStaging.$inferSelect
export type BackgroundImageRow = typeof backgroundImages.$inferSelect
export type AnnouncementRow = typeof announcements.$inferSelect
export type AnnouncementReadRow = typeof announcementReads.$inferSelect
