CREATE TABLE `calendar_feeds` (
	`user_id` varchar(36) NOT NULL,
	`key_hash` varchar(64) NOT NULL,
	`key_encrypted` varchar(255) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `calendar_feeds_user_id` PRIMARY KEY(`user_id`),
	CONSTRAINT `calendar_feeds_key_hash_unique` UNIQUE(`key_hash`)
);
--> statement-breakpoint
CREATE TABLE `visits` (
	`id` varchar(36) NOT NULL,
	`property_id` varchar(36) NOT NULL,
	`contact_id` varchar(36),
	`guest_name` varchar(120),
	`agent_user_id` varchar(36),
	`starts_at` datetime(3) NOT NULL,
	`status` varchar(10) NOT NULL,
	`feedback` varchar(500),
	`sequence` int unsigned NOT NULL DEFAULT 0,
	`created_by_user_id` varchar(36),
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	`anonymized_at` datetime(3),
	CONSTRAINT `visits_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `calendar_feeds` ADD CONSTRAINT `calendar_feeds_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `visits` ADD CONSTRAINT `visits_property_id_properties_id_fk` FOREIGN KEY (`property_id`) REFERENCES `properties`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `visits` ADD CONSTRAINT `visits_contact_id_contacts_id_fk` FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `visits` ADD CONSTRAINT `visits_agent_user_id_users_id_fk` FOREIGN KEY (`agent_user_id`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `visits` ADD CONSTRAINT `visits_created_by_user_id_users_id_fk` FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `visits_starts_at_idx` ON `visits` (`starts_at`);--> statement-breakpoint
CREATE INDEX `visits_agent_starts_idx` ON `visits` (`agent_user_id`,`starts_at`);--> statement-breakpoint
CREATE INDEX `visits_contact_idx` ON `visits` (`contact_id`);