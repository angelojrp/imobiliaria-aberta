CREATE TABLE `property_attribute_values` (
	`property_id` varchar(36) NOT NULL,
	`attribute_id` varchar(36) NOT NULL,
	`text_value` varchar(200),
	`number_value` int unsigned,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `property_attribute_values_property_id_attribute_id_pk` PRIMARY KEY(`property_id`,`attribute_id`)
);
--> statement-breakpoint
CREATE TABLE `property_attributes` (
	`id` varchar(36) NOT NULL,
	`property_type` varchar(20) NOT NULL,
	`label` varchar(60) NOT NULL,
	`value_type` varchar(10) NOT NULL,
	`unit` varchar(20) NOT NULL,
	`is_public` boolean NOT NULL DEFAULT false,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `property_attributes_id` PRIMARY KEY(`id`),
	CONSTRAINT `property_attributes_type_label_idx` UNIQUE(`property_type`,`label`)
);
--> statement-breakpoint
ALTER TABLE `property_attribute_values` ADD CONSTRAINT `property_attribute_values_property_id_properties_id_fk` FOREIGN KEY (`property_id`) REFERENCES `properties`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `property_attribute_values` ADD CONSTRAINT `property_attribute_values_attribute_id_property_attributes_id_fk` FOREIGN KEY (`attribute_id`) REFERENCES `property_attributes`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `property_attribute_values_attribute_idx` ON `property_attribute_values` (`attribute_id`);