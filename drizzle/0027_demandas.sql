CREATE TABLE `demands` (
	`id` varchar(36) NOT NULL,
	`purpose` varchar(10) NOT NULL,
	`property_type` varchar(20),
	`city_code` int unsigned NOT NULL,
	`neighborhood_id` varchar(36),
	`min_price_cents` bigint unsigned,
	`max_price_cents` bigint unsigned,
	`client_name` varchar(120) NOT NULL DEFAULT '',
	`client_contact` varchar(120) NOT NULL DEFAULT '',
	`notes` text NOT NULL,
	`visibility` varchar(12) NOT NULL DEFAULT 'private',
	`status` varchar(10) NOT NULL DEFAULT 'active',
	`created_by_user_id` varchar(36),
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	`closed_at` datetime(3),
	CONSTRAINT `demands_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `demands` ADD CONSTRAINT `demands_city_code_cities_ibge_code_fk` FOREIGN KEY (`city_code`) REFERENCES `cities`(`ibge_code`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `demands` ADD CONSTRAINT `demands_neighborhood_id_neighborhoods_id_fk` FOREIGN KEY (`neighborhood_id`) REFERENCES `neighborhoods`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `demands` ADD CONSTRAINT `demands_created_by_user_id_users_id_fk` FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `demands_status_updated_idx` ON `demands` (`status`,`updated_at`);--> statement-breakpoint
CREATE INDEX `demands_created_by_idx` ON `demands` (`created_by_user_id`);