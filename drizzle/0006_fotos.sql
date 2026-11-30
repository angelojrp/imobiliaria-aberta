CREATE TABLE `property_photos` (
	`id` varchar(36) NOT NULL,
	`property_id` varchar(36) NOT NULL,
	`storage_key` varchar(64) NOT NULL,
	`format` varchar(10) NOT NULL,
	`width` int unsigned NOT NULL,
	`height` int unsigned NOT NULL,
	`byte_size` int unsigned NOT NULL,
	`position` smallint unsigned NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `property_photos_id` PRIMARY KEY(`id`),
	CONSTRAINT `property_photos_storage_key_unique` UNIQUE(`storage_key`)
);
--> statement-breakpoint
ALTER TABLE `property_photos` ADD CONSTRAINT `property_photos_property_id_properties_id_fk` FOREIGN KEY (`property_id`) REFERENCES `properties`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `property_photos_property_position_idx` ON `property_photos` (`property_id`,`position`);