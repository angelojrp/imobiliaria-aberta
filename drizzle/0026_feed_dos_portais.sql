CREATE TABLE `portal_feed_keys` (
	`id` varchar(36) NOT NULL,
	`created_by_user_id` varchar(36),
	`created_at` datetime(3) NOT NULL,
	`last_read_at` datetime(3),
	`revoked_at` datetime(3),
	CONSTRAINT `portal_feed_keys_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `offers` ADD `share_on_portals` boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `properties` ADD `postal_code` char(8);--> statement-breakpoint
ALTER TABLE `properties` ADD `subtype` varchar(30);--> statement-breakpoint
ALTER TABLE `portal_feed_keys` ADD CONSTRAINT `portal_feed_keys_created_by_user_id_users_id_fk` FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `portal_feed_keys_revoked_at_idx` ON `portal_feed_keys` (`revoked_at`);