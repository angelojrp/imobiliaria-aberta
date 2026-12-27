ALTER TABLE `contacts` MODIFY COLUMN `origin` varchar(10);--> statement-breakpoint
ALTER TABLE `contacts` MODIFY COLUMN `consent_version` varchar(20);--> statement-breakpoint
ALTER TABLE `contacts` MODIFY COLUMN `consent_at` datetime(3);--> statement-breakpoint
ALTER TABLE `contacts` ADD `channel` varchar(12) DEFAULT 'site' NOT NULL;--> statement-breakpoint
ALTER TABLE `contacts` ADD `destination_id` varchar(36);--> statement-breakpoint
ALTER TABLE `contacts` ADD `registered_by_user_id` varchar(36);--> statement-breakpoint
ALTER TABLE `contacts` ADD CONSTRAINT `contacts_registered_by_user_id_users_id_fk` FOREIGN KEY (`registered_by_user_id`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- O aviso de privacidade ganha a seção do contato registrado no painel (#488), feita da
-- privacy-v2. Quem editou a página recebe a seção no fim dela, pela âncora, e a pendência
-- para comparar. Pode rodar de novo.
INSERT INTO `terms` (`kind`, `version`, `origin`, `body`, `published_at`)
SELECT `kind`, 'privacy-v3', `origin`,
	REPLACE(REPLACE(REPLACE(REPLACE(`body`,
		'## Pedido para anunciar ou avaliar um imóvel {#proprietario}',
		'## Contato por telefone, WhatsApp ou portal {#contato-registrado}

Quando você fala com a gente por outro canal (telefone, WhatsApp, portal de imóveis, placa, indicação ou pessoalmente), quem atende pode registrar o seu pedido. Guardamos:

- seu nome e telefone com DDD;
- seu e-mail, só se você informar (é opcional);
- se o pedido é de visita ou de informação e o imóvel;
- como você chegou até nós, quem registrou e quando.

**Para quê:** só para retornar o contato sobre aquele imóvel e acompanhar o atendimento. **Base legal:** os passos que você pediu antes de um contrato (art. 7º, V). O registro não diz que você marcou a autorização do site. A confirmação por e-mail só é enviada se você informar o endereço para isso.

Quem vê, o prazo e a forma de apagar são os mesmos do pedido feito no site.

## Pedido para anunciar ou avaliar um imóvel {#proprietario}'),
		'Se o pedido veio pelo site, a visita usa',
		'Se há um pedido seu, feito no site ou registrado por quem atende, a visita usa'),
		'Se você pediu a visita por outro canal (WhatsApp ou telefone), guardamos só o seu nome',
		'Se a visita foi marcada sem registrar um pedido, guardamos só o seu nome'),
		'O nome de quem pediu por outro canal é apagado',
		'O nome de quem não tem um pedido registrado é apagado'),
	'2026-12-27 12:00:00.000'
FROM `terms` `initial` WHERE `initial`.`kind` = 'privacy' AND `initial`.`version` = 'privacy-v2'
ON DUPLICATE KEY UPDATE `version` = `terms`.`version`;
