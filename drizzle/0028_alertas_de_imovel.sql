CREATE TABLE `search_alert_notifications` (
	`alert_id` varchar(36) NOT NULL,
	`offer_id` varchar(36) NOT NULL,
	`notified_at` datetime(3) NOT NULL,
	CONSTRAINT `search_alert_notifications_alert_id_offer_id_pk` PRIMARY KEY(`alert_id`,`offer_id`)
);
--> statement-breakpoint
CREATE TABLE `search_alerts` (
	`id` varchar(36) NOT NULL,
	`email` varchar(254) NOT NULL,
	`purpose` varchar(10),
	`property_type` varchar(20),
	`locality` varchar(100),
	`neighborhood_id` varchar(36),
	`max_price_cents` bigint unsigned,
	`consent_version` varchar(20) NOT NULL,
	`consent_at` datetime(3) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`confirmed_at` datetime(3),
	`confirmation_sent_at` datetime(3),
	CONSTRAINT `search_alerts_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `search_alert_notifications` ADD CONSTRAINT `search_alert_notifications_alert_id_search_alerts_id_fk` FOREIGN KEY (`alert_id`) REFERENCES `search_alerts`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `search_alert_notifications` ADD CONSTRAINT `search_alert_notifications_offer_id_offers_id_fk` FOREIGN KEY (`offer_id`) REFERENCES `offers`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `search_alerts` ADD CONSTRAINT `search_alerts_neighborhood_id_neighborhoods_id_fk` FOREIGN KEY (`neighborhood_id`) REFERENCES `neighborhoods`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `search_alerts_email_idx` ON `search_alerts` (`email`);--> statement-breakpoint
CREATE INDEX `search_alerts_confirmed_idx` ON `search_alerts` (`confirmed_at`);