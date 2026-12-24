CREATE TABLE `social_posts` (
	`id` varchar(36) NOT NULL,
	`offer_id` varchar(36) NOT NULL,
	`status` varchar(12) NOT NULL,
	`approved_at` datetime(3),
	`approved_by` varchar(36),
	`digest` char(64),
	`integrator` varchar(50),
	`account_id` varchar(100),
	`account_name` varchar(100),
	`project_id` varchar(100),
	`caption` text,
	`price_cents` bigint unsigned,
	`media_ids` text,
	`request_key` varchar(36),
	`request_body` text,
	`requested_at` datetime(3),
	`external_id` varchar(100),
	`url` varchar(500),
	`posted_at` datetime(3),
	`failure` varchar(30),
	`attempts` smallint unsigned NOT NULL DEFAULT 0,
	`due_at` datetime(3),
	`claim` varchar(36),
	`claimed_until` datetime(3),
	`change_seen` varchar(40),
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `social_posts_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `social_posts` ADD CONSTRAINT `social_posts_offer_id_offers_id_fk` FOREIGN KEY (`offer_id`) REFERENCES `offers`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `social_posts_offer_created_idx` ON `social_posts` (`offer_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `social_posts_status_due_idx` ON `social_posts` (`status`,`due_at`);