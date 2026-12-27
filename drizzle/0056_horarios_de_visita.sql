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
ALTER TABLE `visit_schedules` ADD CONSTRAINT `visit_schedules_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- O aviso de privacidade passa a citar o horário escolhido no anúncio (#495). Versão
-- publicada não muda (#482), então é uma nova, feita da privacy-v1. Quem editou a página
-- continua com a dele e recebe a pendência para comparar. Pode rodar de novo.
INSERT INTO `terms` (`kind`, `version`, `origin`, `body`, `published_at`)
SELECT `kind`, 'privacy-v2', `origin`,
	REPLACE(REPLACE(`body`,
		'o melhor período e a mensagem, se houver;',
		'o melhor período ou o horário que você escolher e a mensagem, se houver;'),
		'a visita usa os dados dele e segue o mesmo prazo. Se você pediu',
		'a visita usa os dados dele e segue o mesmo prazo. O horário que você escolhe no anúncio fica reservado até o corretor confirmar ou propor outro. O anúncio mostra só os horários livres, sem dizer quem ocupou os demais. Se você pediu'),
	'2026-12-26 16:35:47.000'
FROM `terms` `initial` WHERE `initial`.`kind` = 'privacy' AND `initial`.`version` = 'privacy-v1'
ON DUPLICATE KEY UPDATE `version` = `terms`.`version`;
