CREATE TABLE `neighborhoods` (
	`id` varchar(36) NOT NULL,
	`city_code` int unsigned NOT NULL,
	`name` varchar(100) NOT NULL,
	`slug` varchar(160) NOT NULL,
	`description` varchar(600) NOT NULL DEFAULT '',
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `neighborhoods_id` PRIMARY KEY(`id`),
	CONSTRAINT `neighborhoods_slug_idx` UNIQUE(`slug`)
);
--> statement-breakpoint
ALTER TABLE `properties` ADD `neighborhood_id` varchar(36);--> statement-breakpoint
ALTER TABLE `neighborhoods` ADD CONSTRAINT `neighborhoods_city_code_cities_ibge_code_fk` FOREIGN KEY (`city_code`) REFERENCES `cities`(`ibge_code`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `neighborhoods_city_idx` ON `neighborhoods` (`city_code`);--> statement-breakpoint
ALTER TABLE `properties` ADD CONSTRAINT `properties_neighborhood_id_neighborhoods_id_fk` FOREIGN KEY (`neighborhood_id`) REFERENCES `neighborhoods`(`id`) ON DELETE no action ON UPDATE no action;