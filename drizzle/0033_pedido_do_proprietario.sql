CREATE TABLE `owner_leads` (
	`contact_id` varchar(36) NOT NULL,
	`purpose` varchar(10) NOT NULL,
	`property_type` varchar(20) NOT NULL,
	`city_code` int unsigned NOT NULL,
	`neighborhood` varchar(100) NOT NULL,
	`area` decimal(10,1),
	`bedrooms` smallint unsigned,
	CONSTRAINT `owner_leads_contact_id` PRIMARY KEY(`contact_id`)
);
--> statement-breakpoint
ALTER TABLE `contacts` MODIFY COLUMN `offer_id` varchar(36);--> statement-breakpoint
ALTER TABLE `property_owners` MODIFY COLUMN `notes` varchar(700);--> statement-breakpoint
ALTER TABLE `contacts` ADD `converted_property_id` varchar(36);--> statement-breakpoint
ALTER TABLE `owner_leads` ADD CONSTRAINT `owner_leads_contact_id_contacts_id_fk` FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `owner_leads` ADD CONSTRAINT `owner_leads_city_code_cities_ibge_code_fk` FOREIGN KEY (`city_code`) REFERENCES `cities`(`ibge_code`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `contacts` ADD CONSTRAINT `contacts_converted_property_id_properties_id_fk` FOREIGN KEY (`converted_property_id`) REFERENCES `properties`(`id`) ON DELETE set null ON UPDATE no action;