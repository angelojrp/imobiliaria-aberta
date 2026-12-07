-- Título e descrição para o Google (#152): texto que o corretor escreve por imóvel.
-- Só acrescenta colunas com padrão vazio; vazio significa usar o texto gerado.
ALTER TABLE `properties` ADD `seo_title` varchar(70) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `properties` ADD `seo_description` varchar(160) DEFAULT '' NOT NULL;