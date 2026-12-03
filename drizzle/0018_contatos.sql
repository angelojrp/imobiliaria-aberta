CREATE TABLE `contacts` (
	`id` varchar(36) NOT NULL,
	`offer_id` varchar(36) NOT NULL,
	`kind` varchar(10) NOT NULL,
	`period` varchar(10),
	`name` varchar(120),
	`phone` varchar(15),
	`message` varchar(500),
	`origin` varchar(10) NOT NULL,
	`status` varchar(10) NOT NULL,
	`consent_version` varchar(20) NOT NULL,
	`consent_at` datetime(3) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	`closed_at` datetime(3),
	`anonymized_at` datetime(3),
	CONSTRAINT `contacts_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `contacts` ADD CONSTRAINT `contacts_offer_id_offers_id_fk` FOREIGN KEY (`offer_id`) REFERENCES `offers`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `contacts_status_created_idx` ON `contacts` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `contacts_offer_phone_idx` ON `contacts` (`offer_id`,`phone`);