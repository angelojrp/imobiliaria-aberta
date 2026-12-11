-- Aviso explícito ao marketplace (ADR-023, #375): ofertas que mudam o feed sem
-- mudar a data de alteração (apagadas, marcadas ou desmarcadas para o
-- marketplace) e as marcas de catalog.reset, advertiser.changed e
-- connection.revoked por conexão. Tabela nova e colunas anuláveis: nada muda.
CREATE TABLE `feed_offer_changes` (
	`offer_id` varchar(36) NOT NULL,
	`changed_at` datetime(3) NOT NULL,
	CONSTRAINT `feed_offer_changes_offer_id` PRIMARY KEY(`offer_id`)
);
--> statement-breakpoint
ALTER TABLE `marketplace_credentials` ADD `notice_reset_at` datetime(3);--> statement-breakpoint
ALTER TABLE `marketplace_credentials` ADD `notice_advertiser_at` datetime(3);--> statement-breakpoint
ALTER TABLE `marketplace_credentials` ADD `notice_revoke_at` datetime(3);--> statement-breakpoint
CREATE INDEX `feed_offer_changes_changed_at_idx` ON `feed_offer_changes` (`changed_at`);