CREATE TABLE `marketplace_credentials` (
	`id` varchar(36) NOT NULL,
	`token_hash` char(64) NOT NULL,
	`token_hint` varchar(8) NOT NULL,
	`created_by_user_id` varchar(36),
	`created_at` datetime(3) NOT NULL,
	`last_used_at` datetime(3),
	`revoked_at` datetime(3),
	CONSTRAINT `marketplace_credentials_id` PRIMARY KEY(`id`),
	CONSTRAINT `marketplace_credentials_token_hash_unique` UNIQUE(`token_hash`)
);
--> statement-breakpoint
ALTER TABLE `offers` ADD `share_on_marketplace` boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `marketplace_credentials` ADD CONSTRAINT `marketplace_credentials_created_by_user_id_users_id_fk` FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `marketplace_credentials_revoked_at_idx` ON `marketplace_credentials` (`revoked_at`);