ALTER TABLE `properties` ADD `city` varchar(100) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `properties` ADD `neighborhood` varchar(100) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `properties` ADD `reference` varchar(200) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `properties` ADD `latitude` decimal(9,6);--> statement-breakpoint
ALTER TABLE `properties` ADD `longitude` decimal(9,6);--> statement-breakpoint
ALTER TABLE `properties` ADD `location_precision` varchar(20) DEFAULT 'city' NOT NULL;