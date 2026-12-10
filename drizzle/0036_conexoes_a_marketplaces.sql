ALTER TABLE `marketplace_credentials` ADD `name` varchar(100);--> statement-breakpoint
ALTER TABLE `marketplace_credentials` ADD `origin` varchar(300);--> statement-breakpoint
ALTER TABLE `marketplace_credentials` ADD `client_id` varchar(2000);--> statement-breakpoint
ALTER TABLE `marketplace_credentials` ADD `policy_uri` varchar(2000);--> statement-breakpoint
ALTER TABLE `marketplace_credentials` ADD `region` text;--> statement-breakpoint
ALTER TABLE `marketplace_credentials` ADD `capabilities` text;--> statement-breakpoint
ALTER TABLE `marketplace_credentials` ADD `status_endpoint` varchar(2000);--> statement-breakpoint
ALTER TABLE `marketplace_credentials` ADD `connection_token` text;--> statement-breakpoint
ALTER TABLE `marketplace_credentials` ADD `status` varchar(16);--> statement-breakpoint
ALTER TABLE `marketplace_credentials` ADD `status_message` varchar(500);--> statement-breakpoint
ALTER TABLE `marketplace_credentials` ADD `status_checked_at` datetime(3);--> statement-breakpoint
CREATE INDEX `marketplace_credentials_origin_idx` ON `marketplace_credentials` (`origin`);