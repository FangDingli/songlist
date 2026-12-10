CREATE TABLE `announcement_reads` (
	`account_id` integer NOT NULL,
	`announcement_id` integer NOT NULL,
	`read_at` text NOT NULL,
	PRIMARY KEY(`account_id`, `announcement_id`),
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`announcement_id`) REFERENCES `announcements`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_announcement_reads_account` ON `announcement_reads` (`account_id`);--> statement-breakpoint
CREATE TABLE `announcements` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`title` text NOT NULL,
	`content` text NOT NULL,
	`level` text DEFAULT 'info' NOT NULL,
	`pinned` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`author_id` integer,
	`published_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`author_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "chk_announcements_title_nonempty" CHECK(length(trim("announcements"."title")) > 0),
	CONSTRAINT "chk_announcements_content_nonempty" CHECK(length(trim("announcements"."content")) > 0),
	CONSTRAINT "chk_announcements_level" CHECK("announcements"."level" IN ('info', 'warning', 'success')),
	CONSTRAINT "chk_announcements_pinned" CHECK("announcements"."pinned" IN (0, 1)),
	CONSTRAINT "chk_announcements_status" CHECK("announcements"."status" IN ('draft', 'published'))
);
--> statement-breakpoint
CREATE INDEX `idx_announcements_status_pub` ON `announcements` (`status`,"pinned" desc,"published_at" desc,"id" desc);