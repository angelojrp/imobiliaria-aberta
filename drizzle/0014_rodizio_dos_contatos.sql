ALTER TABLE `contacts` ADD `assigned_member_id` varchar(36);--> statement-breakpoint
ALTER TABLE `team_members` ADD `in_rotation` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `contacts` ADD CONSTRAINT `contacts_assigned_member_id_team_members_id_fk` FOREIGN KEY (`assigned_member_id`) REFERENCES `team_members`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `contacts_assigned_created_idx` ON `contacts` (`assigned_member_id`,`created_at`);