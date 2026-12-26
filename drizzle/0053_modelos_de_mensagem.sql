CREATE TABLE `message_templates` (
	`scope` varchar(36) NOT NULL,
	`situation` varchar(30) NOT NULL,
	`member_id` varchar(36),
	`body` text NOT NULL,
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `message_templates_scope_situation_pk` PRIMARY KEY(`scope`,`situation`)
);
--> statement-breakpoint
ALTER TABLE `message_templates` ADD CONSTRAINT `message_templates_member_id_team_members_id_fk` FOREIGN KEY (`member_id`) REFERENCES `team_members`(`id`) ON DELETE cascade ON UPDATE no action;