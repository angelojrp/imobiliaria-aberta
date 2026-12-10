CREATE TABLE `marketplace_authorizations` (
	`id` varchar(36) NOT NULL,
	`user_id` varchar(36) NOT NULL,
	`client_id` varchar(2000) NOT NULL,
	`origin` varchar(300) NOT NULL,
	`redirect_uri` varchar(2000) NOT NULL,
	`state` varchar(512) NOT NULL,
	`scope` varchar(200) NOT NULL,
	`code_challenge` varchar(64) NOT NULL,
	`client` text NOT NULL,
	`code_hash` char(64),
	`created_at` datetime(3) NOT NULL,
	`expires_at` datetime(3) NOT NULL,
	`used_at` datetime(3),
	`issued_token_hash` char(64),
	`reused_at` datetime(3),
	CONSTRAINT `marketplace_authorizations_id` PRIMARY KEY(`id`),
	CONSTRAINT `marketplace_authorizations_code_hash_unique` UNIQUE(`code_hash`)
);
--> statement-breakpoint
ALTER TABLE `marketplace_authorizations` ADD CONSTRAINT `marketplace_authorizations_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `marketplace_authorizations_user_expires_idx` ON `marketplace_authorizations` (`user_id`,`expires_at`);--> statement-breakpoint
CREATE INDEX `marketplace_authorizations_expires_at_idx` ON `marketplace_authorizations` (`expires_at`);