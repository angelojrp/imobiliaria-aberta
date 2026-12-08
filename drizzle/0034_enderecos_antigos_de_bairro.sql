CREATE TABLE `neighborhood_slugs` (
	`slug` varchar(160) NOT NULL,
	`neighborhood_id` varchar(36) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `neighborhood_slugs_slug` PRIMARY KEY(`slug`)
);
--> statement-breakpoint
ALTER TABLE `neighborhood_slugs` ADD CONSTRAINT `neighborhood_slugs_neighborhood_id_neighborhoods_id_fk` FOREIGN KEY (`neighborhood_id`) REFERENCES `neighborhoods`(`id`) ON DELETE cascade ON UPDATE no action;