CREATE TABLE `property_owners` (
	`property_id` varchar(36) NOT NULL,
	`name` varchar(120) NOT NULL,
	`phone` varchar(15),
	`email` varchar(254),
	`notes` varchar(500),
	`auth_type` varchar(14),
	`starts_on` date,
	`expires_on` date,
	`commission_bp` smallint unsigned,
	`notify_before_expiry` boolean NOT NULL DEFAULT true,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `property_owners_property_id` PRIMARY KEY(`property_id`)
);
--> statement-breakpoint
ALTER TABLE `property_owners` ADD CONSTRAINT `property_owners_property_id_properties_id_fk` FOREIGN KEY (`property_id`) REFERENCES `properties`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `property_owners_expires_idx` ON `property_owners` (`expires_on`);