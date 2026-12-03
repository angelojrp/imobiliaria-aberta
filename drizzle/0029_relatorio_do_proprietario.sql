CREATE TABLE `offer_availability_checks` (
	`offer_id` varchar(36) NOT NULL,
	`day` date NOT NULL,
	CONSTRAINT `offer_availability_checks_offer_id_day_pk` PRIMARY KEY(`offer_id`,`day`)
);
--> statement-breakpoint
CREATE TABLE `owner_report_links` (
	`property_id` varchar(36) NOT NULL,
	`key_hash` varchar(64) NOT NULL,
	`key_encrypted` varchar(255) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`expires_at` datetime(3) NOT NULL,
	CONSTRAINT `owner_report_links_property_id` PRIMARY KEY(`property_id`),
	CONSTRAINT `owner_report_links_key_hash_unique` UNIQUE(`key_hash`)
);
--> statement-breakpoint
ALTER TABLE `offer_availability_checks` ADD CONSTRAINT `offer_availability_checks_offer_id_offers_id_fk` FOREIGN KEY (`offer_id`) REFERENCES `offers`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `owner_report_links` ADD CONSTRAINT `owner_report_links_property_id_properties_id_fk` FOREIGN KEY (`property_id`) REFERENCES `properties`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `offer_availability_checks_day_idx` ON `offer_availability_checks` (`day`);--> statement-breakpoint
-- A última confirmação já gravada vira o primeiro dia do histórico (#177).
-- Horário de Brasília: UTC-3 fixo desde 2019, o mesmo dos contadores.
INSERT IGNORE INTO `offer_availability_checks` (`offer_id`, `day`)
SELECT `id`, DATE(DATE_SUB(`availability_checked_at`, INTERVAL 3 HOUR)) FROM `offers`
WHERE `available` = true AND `availability_checked_at` IS NOT NULL;
