-- Aviso de mudança ao marketplace (ADR-023, #374): endereço do aviso e estado do
-- despachante por conexão (pendência, marca d'água, novas tentativas, reserva e
-- último resultado). Só colunas anuláveis ou com padrão: nenhuma conexão muda.
ALTER TABLE `marketplace_credentials` ADD `webhook_endpoint` varchar(2000);--> statement-breakpoint
ALTER TABLE `marketplace_credentials` ADD `notice_due_at` datetime(3);--> statement-breakpoint
ALTER TABLE `marketplace_credentials` ADD `notice_pending_since` datetime(3);--> statement-breakpoint
ALTER TABLE `marketplace_credentials` ADD `notice_changed_at` datetime(3);--> statement-breakpoint
ALTER TABLE `marketplace_credentials` ADD `notice_watermark` datetime(3);--> statement-breakpoint
ALTER TABLE `marketplace_credentials` ADD `notice_attempts` smallint unsigned DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `marketplace_credentials` ADD `notice_claim` char(36);--> statement-breakpoint
ALTER TABLE `marketplace_credentials` ADD `notice_claimed_until` datetime(3);--> statement-breakpoint
ALTER TABLE `marketplace_credentials` ADD `notice_delivered_at` datetime(3);--> statement-breakpoint
ALTER TABLE `marketplace_credentials` ADD `notice_failed_at` datetime(3);--> statement-breakpoint
ALTER TABLE `marketplace_credentials` ADD `notice_failure` varchar(40);