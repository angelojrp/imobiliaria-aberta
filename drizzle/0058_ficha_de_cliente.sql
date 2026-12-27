CREATE TABLE `customers` (
	`id` varchar(36) NOT NULL,
	`name` varchar(120) NOT NULL,
	`phone` varchar(15) NOT NULL,
	`email` varchar(254),
	`notes` text NOT NULL,
	`assigned_member_id` varchar(36),
	`consent_version` varchar(20) NOT NULL,
	`consent_on` date NOT NULL,
	`retention_months` smallint unsigned NOT NULL,
	`registered_by_user_id` varchar(36),
	`interacted_at` datetime(3) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `customers_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `contacts` ADD `customer_id` varchar(36);--> statement-breakpoint
ALTER TABLE `contacts` ADD `stage_changed_at` datetime(3);--> statement-breakpoint
ALTER TABLE `demands` ADD `customer_id` varchar(36);--> statement-breakpoint
ALTER TABLE `demands` ADD `anonymized_at` datetime(3);--> statement-breakpoint
ALTER TABLE `demands` ADD `reopened_at` datetime(3);--> statement-breakpoint
ALTER TABLE `visits` ADD `customer_id` varchar(36);--> statement-breakpoint
ALTER TABLE `customers` ADD CONSTRAINT `customers_assigned_member_id_team_members_id_fk` FOREIGN KEY (`assigned_member_id`) REFERENCES `team_members`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `customers` ADD CONSTRAINT `customers_registered_by_user_id_users_id_fk` FOREIGN KEY (`registered_by_user_id`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `customers_phone_idx` ON `customers` (`phone`);--> statement-breakpoint
CREATE INDEX `customers_assigned_idx` ON `customers` (`assigned_member_id`);--> statement-breakpoint
ALTER TABLE `contacts` ADD CONSTRAINT `contacts_customer_id_customers_id_fk` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `demands` ADD CONSTRAINT `demands_customer_id_customers_id_fk` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `visits` ADD CONSTRAINT `visits_customer_id_customers_id_fk` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `contacts_customer_idx` ON `contacts` (`customer_id`);--> statement-breakpoint
CREATE INDEX `demands_customer_idx` ON `demands` (`customer_id`);--> statement-breakpoint
CREATE INDEX `visits_customer_idx` ON `visits` (`customer_id`);--> statement-breakpoint
-- O encerramento já feito por uma pessoa conta como interação da ficha. Pode rodar de novo.
UPDATE `contacts` SET `stage_changed_at` = `closed_at`
WHERE `closed_at` IS NOT NULL AND `anonymized_at` IS NULL AND `stage_changed_at` IS NULL;--> statement-breakpoint
-- Termo da ficha de cliente (#487, ADR-011, emenda da #486). Pode rodar de novo.
INSERT INTO `terms` (`kind`, `version`, `origin`, `body`, `published_at`) VALUES
('customer', 'customer-v1', 'project', 'Guardamos seu nome, telefone, e-mail (se informado), o que você procura e as anotações do atendimento para continuar ajudando você a encontrar um imóvel. Os dados são apagados {prazo} depois do último atendimento, ou antes, se você pedir.', '2026-12-27 18:00:00.000')
ON DUPLICATE KEY UPDATE `version` = `terms`.`version`;--> statement-breakpoint
-- O aviso de privacidade ganha a seção da ficha, feita da privacy-v3. Quem editou a página
-- recebe a seção no fim dela, pela âncora, e a pendência para comparar. Pode rodar de novo.
INSERT INTO `terms` (`kind`, `version`, `origin`, `body`, `published_at`)
SELECT `kind`, 'privacy-v4', `origin`,
	REPLACE(REPLACE(REPLACE(`body`,
		'## Pedido para anunciar ou avaliar um imóvel {#proprietario}',
		'## Ficha de cliente {#cliente}

Se você procura um imóvel e concorda, quem atende pode criar uma ficha sua, para continuar ajudando depois do primeiro pedido. Um pedido feito no site nunca vira ficha sozinho. Guardamos:

- seu nome e telefone com DDD;
- seu e-mail, só se você informar (é opcional);
- o que você procura e as anotações do atendimento;
- quem atende você, quem criou a ficha, a versão do texto com que você concordou e o dia em que isso aconteceu.

A ficha reúne os seus pedidos, as suas visitas e as suas buscas. Não pedimos documentos, endereço nem renda. **Para quê:** só para continuar ajudando você a encontrar um imóvel. **Base legal:** o seu consentimento (art. 7º, I), dado a quem atende e registrado por essa pessoa.

Os dados são apagados {prazo-ficha} depois do último atendimento, ou antes, se você pedir. Os pedidos e as visitas ligados à ficha seguem o prazo dela, e perdem a identificação quando ela é apagada. O link "Apagar meus dados", do e-mail de um desses pedidos, apaga também a ficha.

**Quem vê:** as pessoas da equipe que usam o painel do site, e o corretor só as fichas dele. A ficha nunca aparece no site nem é enviada a portais.

## Pedido para anunciar ou avaliar um imóvel {#proprietario}'),
		'é apagado {prazo} depois da data da visita.',
		'é apagado {prazo} depois da data da visita ou, se você tiver uma [ficha de cliente](#cliente), junto com ela.'),
		'Um pedido sem nenhuma movimentação por {prazo} também é encerrado e apagado.',
		'Um pedido sem nenhuma movimentação por {prazo} também é encerrado e apagado. O pedido ligado a uma [ficha de cliente](#cliente) segue o prazo dela.'),
	'2026-12-27 18:00:00.000'
FROM `terms` `initial` WHERE `initial`.`kind` = 'privacy' AND `initial`.`version` = 'privacy-v3'
ON DUPLICATE KEY UPDATE `version` = `terms`.`version`;
