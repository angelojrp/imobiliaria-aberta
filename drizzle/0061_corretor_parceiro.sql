CREATE TABLE `partnerships` (
	`id` varchar(36) NOT NULL,
	`property_id` varchar(36),
	`contact_id` varchar(36),
	`customer_id` varchar(36),
	`name` varchar(120) NOT NULL,
	`creci` varchar(30),
	`phone` varchar(15),
	`share_bp` smallint unsigned,
	`notes` varchar(300),
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `partnerships_id` PRIMARY KEY(`id`),
	CONSTRAINT `partnerships_property_id_unique` UNIQUE(`property_id`),
	CONSTRAINT `partnerships_contact_id_unique` UNIQUE(`contact_id`),
	CONSTRAINT `partnerships_customer_id_unique` UNIQUE(`customer_id`)
);
--> statement-breakpoint
ALTER TABLE `partnerships` ADD CONSTRAINT `partnerships_property_id_properties_id_fk` FOREIGN KEY (`property_id`) REFERENCES `properties`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `partnerships` ADD CONSTRAINT `partnerships_contact_id_contacts_id_fk` FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `partnerships` ADD CONSTRAINT `partnerships_customer_id_customers_id_fk` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- O aviso de privacidade ganha a seção do corretor parceiro (#528), a partir da privacy-v5. Quem
-- editou a página recebe a seção no fim dela, pela âncora, e a pendência para comparar. Pode rodar
-- de novo.
INSERT INTO `terms` (`kind`, `version`, `origin`, `body`, `published_at`)
SELECT `kind`, 'privacy-v6', `origin`,
	REPLACE(`body`,
		'## Por quanto tempo {#prazo}',
		'## Corretor parceiro {#parceiro}

Se você é corretor e divide um negócio com a gente, quem atende pode anotar a parceria no imóvel, no pedido ou na ficha do cliente. Guardamos o seu nome e, se informados, o CRECI, o telefone, o percentual combinado e uma observação curta. **Para quê:** só para cumprir o que foi combinado entre nós. **Base legal:** a parceria de que você faz parte (art. 7º, V).

A anotação é apagada junto com o imóvel, o pedido ou a ficha em que está, ou antes, se você pedir. **Quem vê:** só as pessoas da equipe que já podem ver esse registro no painel. Ela nunca aparece no site nem é enviada a portais.

## Por quanto tempo {#prazo}'),
	'2026-12-27 23:00:00.000'
FROM `terms` `initial` WHERE `initial`.`kind` = 'privacy' AND `initial`.`version` = 'privacy-v5'
ON DUPLICATE KEY UPDATE `version` = `terms`.`version`;
