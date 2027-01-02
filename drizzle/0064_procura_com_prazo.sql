ALTER TABLE `demands` ADD `retention_months` smallint unsigned DEFAULT 6 NOT NULL;--> statement-breakpoint
ALTER TABLE `demands` ADD `grace_until` datetime(3);--> statement-breakpoint
-- As procuras que já existem ganham o prazo que o site aplica hoje e 30 dias de carência (#574,
-- ADR-011): nada é apagado na atualização. Pode rodar de novo sem recomeçar a carência.
UPDATE `demands` SET
	`retention_months` = LEAST(60, GREATEST(6, COALESCE(
		(SELECT CAST(`value` AS UNSIGNED) FROM `app_settings` WHERE `key` = 'retention.contact.applied' AND `value` REGEXP '^[0-9]{1,3}$'), 6))),
	`grace_until` = DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 30 DAY)
WHERE `anonymized_at` IS NULL AND `grace_until` IS NULL;--> statement-breakpoint
-- O aviso de privacidade ganha a seção da procura, a partir da privacy-v6. Quem editou a página
-- recebe a seção no fim dela, pela âncora, e a pendência para comparar. Pode rodar de novo.
INSERT INTO `terms` (`kind`, `version`, `origin`, `body`, `published_at`)
SELECT `kind`, 'privacy-v7', `origin`,
	REPLACE(`body`,
		'## Pedido para anunciar ou avaliar um imóvel {#proprietario}',
		'## Procura por um imóvel {#procura}

Quando você conta o que procura e pede para ser avisado, quem atende pode anotar isso no painel, mesmo sem criar uma ficha. Guardamos:

- o que você procura: se é para comprar ou alugar, o tipo, a região, a faixa de preço e o tamanho do imóvel;
- seu nome, seu telefone ou e-mail e as observações de quem atende, só se informados;
- quem anotou e quando.

Não pedimos documentos, dados bancários nem informações de saúde, religião ou política. **Para quê:** só para avisar você de imóveis que combinam com o que pediu. **Base legal:** os passos que você pediu antes de um contrato (art. 7º, V).

Seu nome, seu telefone ou e-mail e as observações são apagados {prazo} depois que a procura é encerrada ou, se ela continuar aberta, {prazo} depois da última alteração, ou antes, se você pedir. Fica só o que era procurado, sem dizer por quem. Se você tiver uma [ficha de cliente](#cliente), a procura ligada a ela segue o prazo da ficha.

**Quem vê:** as pessoas da equipe que usam o painel do site, e o corretor só as procuras que ele anotou. Seu nome, seu telefone ou e-mail e as observações nunca aparecem no site nem são enviados a portais. O que você procura pode ser enviado a um marketplace, sem nada que diga quem é você.

## Pedido para anunciar ou avaliar um imóvel {#proprietario}'),
	'2027-01-02 12:00:00.000'
FROM `terms` `initial` WHERE `initial`.`kind` = 'privacy' AND `initial`.`version` = 'privacy-v6'
ON DUPLICATE KEY UPDATE `version` = `terms`.`version`;
