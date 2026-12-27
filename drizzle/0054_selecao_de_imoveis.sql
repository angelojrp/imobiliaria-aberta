CREATE TABLE `property_selection_items` (
	`selection_id` varchar(36) NOT NULL,
	`property_id` varchar(36) NOT NULL,
	`position` int unsigned NOT NULL,
	`purpose` varchar(10),
	CONSTRAINT `property_selection_items_selection_id_property_id_pk` PRIMARY KEY(`selection_id`,`property_id`)
);
--> statement-breakpoint
CREATE TABLE `property_selections` (
	`id` varchar(36) NOT NULL,
	`title` varchar(80) NOT NULL,
	`intro` varchar(500) NOT NULL DEFAULT '',
	`key_hash` varchar(64),
	`key_encrypted` varchar(255),
	`expires_at` datetime(3) NOT NULL,
	`created_by_user_id` varchar(36),
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `property_selections_id` PRIMARY KEY(`id`),
	CONSTRAINT `property_selections_key_hash_unique` UNIQUE(`key_hash`)
);
--> statement-breakpoint
ALTER TABLE `property_selection_items` ADD CONSTRAINT `property_selection_items_selection_fk` FOREIGN KEY (`selection_id`) REFERENCES `property_selections`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `property_selection_items` ADD CONSTRAINT `property_selection_items_property_fk` FOREIGN KEY (`property_id`) REFERENCES `properties`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `property_selections` ADD CONSTRAINT `property_selections_created_by_user_id_users_id_fk` FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `property_selections_author_idx` ON `property_selections` (`created_by_user_id`);