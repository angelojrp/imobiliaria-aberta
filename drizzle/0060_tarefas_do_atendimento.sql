CREATE TABLE `service_tasks` (
	`id` varchar(36) NOT NULL,
	`contact_id` varchar(36),
	`customer_id` varchar(36),
	`property_id` varchar(36),
	`text` varchar(200) NOT NULL,
	`due_at` datetime(3) NOT NULL,
	`assignee_user_id` varchar(36),
	`author_user_id` varchar(36),
	`completed_at` datetime(3),
	`completed_by_user_id` varchar(36),
	`reminded_at` datetime(3),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `service_tasks_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `contact_alert_preferences` MODIFY COLUMN `email` boolean NOT NULL DEFAULT true;--> statement-breakpoint
ALTER TABLE `contact_alert_preferences` ADD `task_email` boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `service_tasks` ADD CONSTRAINT `service_tasks_contact_id_contacts_id_fk` FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `service_tasks` ADD CONSTRAINT `service_tasks_customer_id_customers_id_fk` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `service_tasks` ADD CONSTRAINT `service_tasks_property_id_properties_id_fk` FOREIGN KEY (`property_id`) REFERENCES `properties`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `service_tasks` ADD CONSTRAINT `service_tasks_assignee_user_id_users_id_fk` FOREIGN KEY (`assignee_user_id`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `service_tasks` ADD CONSTRAINT `service_tasks_author_user_id_users_id_fk` FOREIGN KEY (`author_user_id`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `service_tasks` ADD CONSTRAINT `service_tasks_completed_by_user_id_users_id_fk` FOREIGN KEY (`completed_by_user_id`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `service_tasks_contact_idx` ON `service_tasks` (`contact_id`);--> statement-breakpoint
CREATE INDEX `service_tasks_customer_idx` ON `service_tasks` (`customer_id`);--> statement-breakpoint
CREATE INDEX `service_tasks_property_idx` ON `service_tasks` (`property_id`);--> statement-breakpoint
CREATE INDEX `service_tasks_due_idx` ON `service_tasks` (`completed_at`,`due_at`);