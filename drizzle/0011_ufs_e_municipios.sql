-- UFs e municípios do IBGE (#163): tabelas de referência e o município do imóvel por
-- código. A carga das listas vem na migração seguinte; a ligação dos imóveis antigos,
-- que depende da UF padrão do site, roda depois das migrações (linkLegacyCities).
CREATE TABLE `cities` (
	`ibge_code` int unsigned NOT NULL,
	`name` varchar(60) NOT NULL,
	`state_code` char(2) NOT NULL,
	CONSTRAINT `cities_ibge_code` PRIMARY KEY(`ibge_code`)
);
--> statement-breakpoint
CREATE TABLE `states` (
	`code` char(2) NOT NULL,
	`ibge_code` tinyint unsigned NOT NULL,
	`name` varchar(40) NOT NULL,
	CONSTRAINT `states_code` PRIMARY KEY(`code`),
	CONSTRAINT `states_ibge_code_unique` UNIQUE(`ibge_code`)
);
--> statement-breakpoint
ALTER TABLE `properties` ADD `city_code` int unsigned;--> statement-breakpoint
ALTER TABLE `cities` ADD CONSTRAINT `cities_state_code_states_code_fk` FOREIGN KEY (`state_code`) REFERENCES `states`(`code`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `cities_state_name_idx` ON `cities` (`state_code`,`name`);--> statement-breakpoint
ALTER TABLE `properties` ADD CONSTRAINT `properties_city_code_cities_ibge_code_fk` FOREIGN KEY (`city_code`) REFERENCES `cities`(`ibge_code`) ON DELETE no action ON UPDATE no action;