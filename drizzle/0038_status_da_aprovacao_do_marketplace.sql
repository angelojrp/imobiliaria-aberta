ALTER TABLE `marketplace_credentials` ADD `status_action_url` varchar(2000);--> statement-breakpoint
ALTER TABLE `marketplace_credentials` ADD `status_updated_at` datetime(3);--> statement-breakpoint
ALTER TABLE `marketplace_credentials` ADD `status_attempted_at` datetime(3);