-- Custos e condições da oferta (#153): condomínio, IPTU e as marcações de venda e aluguel.
-- Só acrescenta colunas nulas ou com padrão, então as ofertas existentes seguem como estão (sem custos, sem condições).
ALTER TABLE `offers` ADD `condo_fee_cents` bigint unsigned;--> statement-breakpoint
ALTER TABLE `offers` ADD `iptu_cents` bigint unsigned;--> statement-breakpoint
ALTER TABLE `offers` ADD `iptu_period` varchar(5) DEFAULT 'month' NOT NULL;--> statement-breakpoint
ALTER TABLE `offers` ADD `accepts_financing` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `offers` ADD `accepts_fgts` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `offers` ADD `accepts_exchange` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `offers` ADD `accepts_pets` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `offers` ADD `furnished` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `offers` ADD `surety_insurance` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `offers` ADD `security_deposit` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `offers` ADD `documents_ok` boolean DEFAULT false NOT NULL;