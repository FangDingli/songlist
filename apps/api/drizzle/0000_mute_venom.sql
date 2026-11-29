CREATE TABLE `accounts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`uid` text NOT NULL,
	`role` text DEFAULT 'user' NOT NULL,
	`password_hash` text NOT NULL,
	`must_change_password` integer DEFAULT 1 NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`last_login_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "chk_accounts_role" CHECK("accounts"."role" IN ('user', 'admin')),
	CONSTRAINT "chk_accounts_must_change_password" CHECK("accounts"."must_change_password" IN (0, 1)),
	CONSTRAINT "chk_accounts_status" CHECK("accounts"."status" IN ('active', 'disabled')),
	CONSTRAINT "chk_accounts_uid_len" CHECK(length("accounts"."uid") BETWEEN 1 AND 20)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_uid_unique` ON `accounts` (`uid`);--> statement-breakpoint
CREATE INDEX `idx_accounts_role` ON `accounts` (`role`);--> statement-breakpoint
CREATE TABLE `audit_logs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`actor_id` integer,
	`actor_role` text NOT NULL,
	`action` text NOT NULL,
	`target_type` text,
	`target_id` text,
	`detail` text,
	`ip` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`actor_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "chk_audit_actor_role" CHECK("audit_logs"."actor_role" IN ('user', 'admin', 'system')),
	CONSTRAINT "chk_audit_action" CHECK("audit_logs"."action" IN ('login_failed', 'password_changed', 'account_changed', 'import_replaced', 'published', 'restored'))
);
--> statement-breakpoint
CREATE INDEX `idx_audit_created` ON `audit_logs` ("created_at" desc);--> statement-breakpoint
CREATE INDEX `idx_audit_action` ON `audit_logs` (`action`,"created_at" desc);--> statement-breakpoint
CREATE TABLE `background_images` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`streamer_id` text NOT NULL,
	`original_path` text NOT NULL,
	`mobile_path` text NOT NULL,
	`desktop_path` text NOT NULL,
	`hash` text NOT NULL,
	`mime` text NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`bytes` integer NOT NULL,
	`optimized_bytes` integer,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` text NOT NULL,
	`replaced_at` text,
	FOREIGN KEY (`streamer_id`) REFERENCES `streamers`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "chk_background_width" CHECK("background_images"."width" > 0),
	CONSTRAINT "chk_background_height" CHECK("background_images"."height" > 0),
	CONSTRAINT "chk_background_bytes" CHECK("background_images"."bytes" >= 0),
	CONSTRAINT "chk_background_status" CHECK("background_images"."status" IN ('active', 'archived'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_background_active` ON `background_images` (`streamer_id`) WHERE "background_images"."status" = 'active';--> statement-breakpoint
CREATE INDEX `idx_background_streamer` ON `background_images` (`streamer_id`,`status`,"created_at" desc);--> statement-breakpoint
CREATE TABLE `import_batches` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`streamer_id` text NOT NULL,
	`source_type` text NOT NULL,
	`source_id` integer,
	`mode` text NOT NULL,
	`operator_id` integer,
	`status` text NOT NULL,
	`stats` text,
	`config_patch` text,
	`warnings` text,
	`created_at` text NOT NULL,
	`applied_at` text,
	`expires_at` text,
	FOREIGN KEY (`streamer_id`) REFERENCES `streamers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_id`) REFERENCES `import_sources`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`operator_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "chk_import_batches_source_type" CHECK("import_batches"."source_type" IN ('excel', 'starlwr', '2some')),
	CONSTRAINT "chk_import_batches_mode" CHECK("import_batches"."mode" IN ('append', 'replace')),
	CONSTRAINT "chk_import_batches_status" CHECK("import_batches"."status" IN ('parsed', 'previewed', 'applied', 'cancelled', 'expired'))
);
--> statement-breakpoint
CREATE INDEX `idx_import_batches_streamer` ON `import_batches` (`streamer_id`,"created_at" desc);--> statement-breakpoint
CREATE INDEX `idx_import_batches_expires` ON `import_batches` (`expires_at`);--> statement-breakpoint
CREATE TABLE `import_sources` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`streamer_id` text NOT NULL,
	`type` text NOT NULL,
	`label` text NOT NULL,
	`config` text NOT NULL,
	`last_sync_at` text,
	`last_status` text,
	`last_error` text,
	`enabled` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`streamer_id`) REFERENCES `streamers`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "chk_import_sources_type" CHECK("import_sources"."type" IN ('starlwr', '2some')),
	CONSTRAINT "chk_import_sources_last_status" CHECK("import_sources"."last_status" IS NULL OR "import_sources"."last_status" IN ('ok', 'error')),
	CONSTRAINT "chk_import_sources_enabled" CHECK("import_sources"."enabled" IN (0, 1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_import_sources_streamer_type` ON `import_sources` (`streamer_id`,`type`);--> statement-breakpoint
CREATE TABLE `import_staging` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`batch_id` integer NOT NULL,
	`row_no` integer NOT NULL,
	`raw` text NOT NULL,
	`normalized_title` text NOT NULL,
	`decision` text DEFAULT 'pending' NOT NULL,
	`matched_song_id` integer,
	`matched_song_ids` text,
	`overrides` text,
	`suggestions` text,
	FOREIGN KEY (`batch_id`) REFERENCES `import_batches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`matched_song_id`) REFERENCES `songs`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "chk_import_staging_decision" CHECK("import_staging"."decision" IN ('pending', 'skip', 'add_anyway', 'reuse', 'force_new'))
);
--> statement-breakpoint
CREATE INDEX `idx_import_staging_batch` ON `import_staging` (`batch_id`,`row_no`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_import_staging_batch_row` ON `import_staging` (`batch_id`,`row_no`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`account_id` integer NOT NULL,
	`csrf_token` text NOT NULL,
	`expires_at` text NOT NULL,
	`created_at` text NOT NULL,
	`last_seen_at` text,
	`ip` text,
	`user_agent` text,
	`revoked_at` text,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_sessions_account` ON `sessions` (`account_id`);--> statement-breakpoint
CREATE INDEX `idx_sessions_expires` ON `sessions` (`expires_at`);--> statement-breakpoint
CREATE TABLE `song_backups` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`streamer_id` text NOT NULL,
	`created_at` text NOT NULL,
	`songs_json` text NOT NULL,
	`hash` text NOT NULL,
	`song_count` integer NOT NULL,
	`format_version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`streamer_id`) REFERENCES `streamers`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "chk_song_backups_count" CHECK("song_backups"."song_count" >= 0)
);
--> statement-breakpoint
CREATE INDEX `idx_song_backups_streamer` ON `song_backups` (`streamer_id`,"created_at" desc,"id" desc);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_song_backups_streamer_hash` ON `song_backups` (`streamer_id`,`hash`);--> statement-breakpoint
CREATE TABLE `songs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`streamer_id` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`title` text NOT NULL,
	`normalized_title` text NOT NULL,
	`singer` text DEFAULT '' NOT NULL,
	`lang` text DEFAULT '' NOT NULL,
	`genre` text DEFAULT '' NOT NULL,
	`sc` text,
	`paid` text,
	`remark` text,
	`video` text,
	`source` text DEFAULT 'manual' NOT NULL,
	`field_provenance` text DEFAULT '{}' NOT NULL,
	`deleted_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`streamer_id`) REFERENCES `streamers`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "chk_songs_title_nonempty" CHECK(length(trim("songs"."title")) > 0),
	CONSTRAINT "chk_songs_source" CHECK("songs"."source" IN ('manual', 'excel', 'starlwr', '2some'))
);
--> statement-breakpoint
CREATE INDEX `idx_songs_streamer_pos` ON `songs` (`streamer_id`,`position`,`id`) WHERE "songs"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `idx_songs_streamer_title` ON `songs` (`streamer_id`,`normalized_title`) WHERE "songs"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `idx_songs_streamer_deleted` ON `songs` (`streamer_id`,`deleted_at`);--> statement-breakpoint
CREATE TABLE `streamer_aliases` (
	`alias_norm` text PRIMARY KEY NOT NULL,
	`alias_display` text NOT NULL,
	`streamer_id` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`streamer_id`) REFERENCES `streamers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_aliases_streamer` ON `streamer_aliases` (`streamer_id`);--> statement-breakpoint
CREATE TABLE `streamers` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` integer NOT NULL,
	`display_order` integer,
	`title` text DEFAULT '' NOT NULL,
	`subtitle` text,
	`avatar` text,
	`avatar_manual` integer DEFAULT 0 NOT NULL,
	`mobile_cols` integer DEFAULT 1 NOT NULL,
	`order_template` text,
	`liveroom_id` text,
	`favicon` text,
	`theme` text,
	`theme_forced` integer DEFAULT 0 NOT NULL,
	`songs_updated_at` text,
	`data_rev` integer DEFAULT 0 NOT NULL,
	`published_rev` integer DEFAULT 0 NOT NULL,
	`published_config_json` text,
	`last_published_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "chk_streamers_id_len" CHECK(length("streamers"."id") BETWEEN 1 AND 32),
	CONSTRAINT "chk_streamers_id_lower" CHECK("streamers"."id" = lower("streamers"."id")),
	CONSTRAINT "chk_streamers_avatar_manual" CHECK("streamers"."avatar_manual" IN (0, 1)),
	CONSTRAINT "chk_streamers_mobile_cols" CHECK("streamers"."mobile_cols" IN (1, 2)),
	CONSTRAINT "chk_streamers_theme_forced" CHECK("streamers"."theme_forced" IN (0, 1)),
	CONSTRAINT "chk_streamers_rev" CHECK("streamers"."published_rev" <= "streamers"."data_rev")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `streamers_account_id_unique` ON `streamers` (`account_id`);--> statement-breakpoint
CREATE INDEX `idx_streamers_order` ON `streamers` (`display_order`,`id`);