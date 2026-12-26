ALTER TABLE `contacts` ADD `retention_months` smallint unsigned DEFAULT 6 NOT NULL;--> statement-breakpoint
ALTER TABLE `visits` ADD `retention_months` smallint unsigned DEFAULT 6 NOT NULL;