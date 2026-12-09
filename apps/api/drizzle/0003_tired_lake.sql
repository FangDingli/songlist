PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_import_batches` (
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
	CONSTRAINT "chk_import_batches_source_type" CHECK("source_type" IN ('excel', 'starlwr', '2some', 'suki')),
	CONSTRAINT "chk_import_batches_mode" CHECK("mode" IN ('append', 'replace')),
	CONSTRAINT "chk_import_batches_status" CHECK("status" IN ('parsed', 'previewed', 'applied', 'cancelled', 'expired'))
);
--> statement-breakpoint
INSERT INTO `__new_import_batches`("id", "streamer_id", "source_type", "source_id", "mode", "operator_id", "status", "stats", "config_patch", "warnings", "created_at", "applied_at", "expires_at") SELECT "id", "streamer_id", "source_type", "source_id", "mode", "operator_id", "status", "stats", "config_patch", "warnings", "created_at", "applied_at", "expires_at" FROM `import_batches`;--> statement-breakpoint
DROP TABLE `import_batches`;--> statement-breakpoint
ALTER TABLE `__new_import_batches` RENAME TO `import_batches`;--> statement-breakpoint
CREATE INDEX `idx_import_batches_streamer` ON `import_batches` (`streamer_id`,"created_at" desc);--> statement-breakpoint
CREATE INDEX `idx_import_batches_expires` ON `import_batches` (`expires_at`);--> statement-breakpoint
CREATE TABLE `__new_import_sources` (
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
	CONSTRAINT "chk_import_sources_type" CHECK("type" IN ('starlwr', '2some', 'suki')),
	CONSTRAINT "chk_import_sources_last_status" CHECK("last_status" IS NULL OR "last_status" IN ('ok', 'error')),
	CONSTRAINT "chk_import_sources_enabled" CHECK("enabled" IN (0, 1))
);
--> statement-breakpoint
INSERT INTO `__new_import_sources`("id", "streamer_id", "type", "label", "config", "last_sync_at", "last_status", "last_error", "enabled", "created_at", "updated_at") SELECT "id", "streamer_id", "type", "label", "config", "last_sync_at", "last_status", "last_error", "enabled", "created_at", "updated_at" FROM `import_sources`;--> statement-breakpoint
DROP TABLE `import_sources`;--> statement-breakpoint
ALTER TABLE `__new_import_sources` RENAME TO `import_sources`;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_import_sources_streamer_type` ON `import_sources` (`streamer_id`,`type`);--> statement-breakpoint
CREATE TABLE `__new_songs` (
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
	CONSTRAINT "chk_songs_title_nonempty" CHECK(length(trim("title")) > 0),
	CONSTRAINT "chk_songs_source" CHECK("source" IN ('manual', 'excel', 'starlwr', '2some', 'suki'))
);
--> statement-breakpoint
INSERT INTO `__new_songs`("id", "streamer_id", "position", "title", "normalized_title", "singer", "lang", "genre", "sc", "paid", "remark", "video", "source", "field_provenance", "deleted_at", "created_at", "updated_at") SELECT "id", "streamer_id", "position", "title", "normalized_title", "singer", "lang", "genre", "sc", "paid", "remark", "video", "source", "field_provenance", "deleted_at", "created_at", "updated_at" FROM `songs`;--> statement-breakpoint
DROP TABLE `songs`;--> statement-breakpoint
ALTER TABLE `__new_songs` RENAME TO `songs`;--> statement-breakpoint
CREATE INDEX `idx_songs_streamer_pos` ON `songs` (`streamer_id`,`position`,`id`) WHERE "songs"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `idx_songs_streamer_title` ON `songs` (`streamer_id`,`normalized_title`) WHERE "songs"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `idx_songs_streamer_deleted` ON `songs` (`streamer_id`,`deleted_at`);--> statement-breakpoint
PRAGMA foreign_keys=ON;
