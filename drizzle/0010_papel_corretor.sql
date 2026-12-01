-- Papel de corretor (#139): liga um acesso a uma pessoa da Equipe e registra quem
-- cadastrou cada imóvel. Só acrescenta colunas opcionais; os imóveis antigos ficam sem autor.
ALTER TABLE `properties` ADD `created_by_user_id` varchar(36);--> statement-breakpoint
ALTER TABLE `team_members` ADD `user_id` varchar(36);--> statement-breakpoint
ALTER TABLE `team_members` ADD CONSTRAINT `team_members_user_id_unique` UNIQUE(`user_id`);--> statement-breakpoint
ALTER TABLE `properties` ADD CONSTRAINT `properties_created_by_user_id_users_id_fk` FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `team_members` ADD CONSTRAINT `team_members_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;