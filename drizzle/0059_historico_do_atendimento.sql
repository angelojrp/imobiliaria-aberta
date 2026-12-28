CREATE TABLE `service_history` (
	`id` varchar(36) NOT NULL,
	`contact_id` varchar(36),
	`customer_id` varchar(36),
	`kind` varchar(12) NOT NULL,
	`note` varchar(1000),
	`stage` varchar(20),
	`lost_reason` varchar(12),
	`member_id` varchar(36),
	`author_user_id` varchar(36),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `service_history_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `contacts` ADD `first_return_at` datetime(3);--> statement-breakpoint
ALTER TABLE `service_history` ADD CONSTRAINT `service_history_contact_id_contacts_id_fk` FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `service_history` ADD CONSTRAINT `service_history_customer_id_customers_id_fk` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `service_history` ADD CONSTRAINT `service_history_member_id_team_members_id_fk` FOREIGN KEY (`member_id`) REFERENCES `team_members`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `service_history` ADD CONSTRAINT `service_history_author_user_id_users_id_fk` FOREIGN KEY (`author_user_id`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `service_history_contact_idx` ON `service_history` (`contact_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `service_history_customer_idx` ON `service_history` (`customer_id`,`created_at`);--> statement-breakpoint
-- O aviso de privacidade passa a citar as anotações e os retornos nos pedidos (#498), a partir
-- da privacy-v4. Quem editou a página recebe a pendência para comparar. Pode rodar de novo.
INSERT INTO `terms` (`kind`, `version`, `origin`, `body`, `published_at`)
SELECT `kind`, 'privacy-v5', `origin`,
	REPLACE(REPLACE(REPLACE(REPLACE(`body`,
		'- o imóvel do anúncio e por onde você chegou a ele (busca, QR Code, link);',
		'- o imóvel do anúncio e por onde você chegou a ele (busca, QR Code, link);
- as anotações de quem atende e as datas em que a equipe retornou;'),
		'- como você chegou até nós, quem registrou e quando.',
		'- como você chegou até nós, quem registrou e quando;
- as anotações de quem atende e as datas em que a equipe retornou.'),
		'- a mensagem, se houver, e por onde você chegou ao site;',
		'- a mensagem, se houver, e por onde você chegou ao site;
- as anotações de quem atende e as datas em que a equipe retornou;'),
		'Nome, telefone, e-mail e mensagem são apagados',
		'Nome, telefone, e-mail, mensagem e as anotações do atendimento são apagados'),
	'2026-12-27 21:00:00.000'
FROM `terms` `initial` WHERE `initial`.`kind` = 'privacy' AND `initial`.`version` = 'privacy-v4'
ON DUPLICATE KEY UPDATE `version` = `terms`.`version`;
