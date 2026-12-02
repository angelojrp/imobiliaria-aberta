CREATE TABLE `offer_daily_stats` (
	`offer_id` varchar(36) NOT NULL,
	`day` date NOT NULL,
	`source` varchar(10) NOT NULL,
	`views` int unsigned NOT NULL DEFAULT 0,
	`whatsapp_clicks` int unsigned NOT NULL DEFAULT 0,
	CONSTRAINT `offer_daily_stats_offer_id_day_source_pk` PRIMARY KEY(`offer_id`,`day`,`source`)
);
--> statement-breakpoint
CREATE TABLE `offer_monthly_stats` (
	`offer_id` varchar(36) NOT NULL,
	`month` date NOT NULL,
	`source` varchar(10) NOT NULL,
	`views` int unsigned NOT NULL DEFAULT 0,
	`whatsapp_clicks` int unsigned NOT NULL DEFAULT 0,
	CONSTRAINT `offer_monthly_stats_offer_id_month_source_pk` PRIMARY KEY(`offer_id`,`month`,`source`)
);
--> statement-breakpoint
ALTER TABLE `offer_daily_stats` ADD CONSTRAINT `offer_daily_stats_offer_id_offers_id_fk` FOREIGN KEY (`offer_id`) REFERENCES `offers`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `offer_monthly_stats` ADD CONSTRAINT `offer_monthly_stats_offer_id_offers_id_fk` FOREIGN KEY (`offer_id`) REFERENCES `offers`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `offer_daily_stats_day_idx` ON `offer_daily_stats` (`day`);--> statement-breakpoint
CREATE INDEX `offer_monthly_stats_month_idx` ON `offer_monthly_stats` (`month`);