-- Oferta de temporada (#241): hospedagem na própria oferta, nula nas outras finalidades.
-- A finalidade "seasonal" é só um código novo em offers.purpose (varchar), sem migração.
ALTER TABLE `offers` ADD `max_guests` smallint unsigned;--> statement-breakpoint
ALTER TABLE `offers` ADD `min_nights` smallint unsigned;--> statement-breakpoint
ALTER TABLE `offers` ADD `cleaning_fee_cents` bigint unsigned;--> statement-breakpoint
ALTER TABLE `offers` ADD `seasonal_rules` text;