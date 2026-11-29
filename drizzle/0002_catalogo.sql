CREATE TABLE `offers` (
	`id` varchar(36) NOT NULL,
	`property_id` varchar(36) NOT NULL,
	`purpose` varchar(10) NOT NULL,
	`price_cents` bigint unsigned NOT NULL,
	`status` varchar(12) NOT NULL,
	`published_at` datetime(3),
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `offers_id` PRIMARY KEY(`id`),
	CONSTRAINT `offers_property_purpose_idx` UNIQUE(`property_id`,`purpose`)
);
--> statement-breakpoint
CREATE TABLE `properties` (
	`id` varchar(36) NOT NULL,
	`type` varchar(20) NOT NULL,
	`title` varchar(120) NOT NULL,
	`description` text NOT NULL,
	`bedrooms` smallint unsigned,
	`bathrooms` smallint unsigned,
	`parking_spaces` smallint unsigned,
	`built_area` int unsigned,
	`land_area` int unsigned,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `properties_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `offers` ADD CONSTRAINT `offers_property_id_properties_id_fk` FOREIGN KEY (`property_id`) REFERENCES `properties`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `offers_status_published_at_idx` ON `offers` (`status`,`published_at`);--> statement-breakpoint
CREATE INDEX `properties_updated_at_idx` ON `properties` (`updated_at`);