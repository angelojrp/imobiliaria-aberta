-- Equipe do site (#67). Só cria a tabela nova; nada existente muda.
-- Para reverter: DROP TABLE `team_members`; (e apagar as fotos da equipe em MEDIA_DIR).
CREATE TABLE `team_members` (
	`id` varchar(36) NOT NULL,
	`name` varchar(120) NOT NULL,
	`role` varchar(80) NOT NULL,
	`creci` varchar(30),
	`whatsapp` varchar(15) NOT NULL,
	`instagram` varchar(300),
	`photo_key` varchar(64),
	`photo_format` varchar(10),
	`photo_width` int unsigned,
	`photo_height` int unsigned,
	`position` smallint unsigned NOT NULL,
	`is_public` boolean NOT NULL DEFAULT true,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `team_members_id` PRIMARY KEY(`id`),
	CONSTRAINT `team_members_photo_key_unique` UNIQUE(`photo_key`)
);
--> statement-breakpoint
CREATE INDEX `team_members_position_idx` ON `team_members` (`position`);