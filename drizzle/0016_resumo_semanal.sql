CREATE TABLE `weekly_digests` (
	`user_id` varchar(36) NOT NULL,
	`enabled` boolean,
	`last_sent_week` date,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `weekly_digests_user_id` PRIMARY KEY(`user_id`)
);
--> statement-breakpoint
ALTER TABLE `weekly_digests` ADD CONSTRAINT `weekly_digests_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;