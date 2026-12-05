ALTER TABLE `streamers` ADD COLUMN `avatar_link_target` text DEFAULT 'live' NOT NULL CHECK(`avatar_link_target` IN ('live', 'profile'));--> statement-breakpoint
ALTER TABLE `background_images` ADD COLUMN `slot` text DEFAULT 'both' NOT NULL CHECK(`slot` IN ('both', 'desktop', 'mobile'));--> statement-breakpoint
DROP INDEX IF EXISTS `uq_background_active`;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_background_active` ON `background_images` (`streamer_id`,`slot`) WHERE `status` = 'active';
