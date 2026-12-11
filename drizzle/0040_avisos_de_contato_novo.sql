-- Preferência "Avisos de contato novo" por pessoa (#232). Sem linha, o aviso por e-mail fica ligado.
CREATE TABLE `contact_alert_preferences` (
	`user_id` varchar(36) NOT NULL,
	`email` boolean NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `contact_alert_preferences_user_id` PRIMARY KEY(`user_id`)
);
--> statement-breakpoint
ALTER TABLE `contact_alert_preferences` ADD CONSTRAINT `contact_alert_preferences_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;