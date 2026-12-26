CREATE TABLE `visit_schedules` (
	`user_id` varchar(36) NOT NULL,
	`duration_minutes` smallint unsigned NOT NULL,
	`windows` text NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `visit_schedules_user_id` PRIMARY KEY(`user_id`)
);
--> statement-breakpoint
ALTER TABLE `visits` ADD `duration_minutes` smallint unsigned DEFAULT 60 NOT NULL;--> statement-breakpoint
ALTER TABLE `visits` ADD `from_site` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `visit_schedules` ADD CONSTRAINT `visit_schedules_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;