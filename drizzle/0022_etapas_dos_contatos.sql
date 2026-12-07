ALTER TABLE `contacts` MODIFY COLUMN `status` varchar(20) NOT NULL;--> statement-breakpoint
ALTER TABLE `contacts` ADD `lost_reason` varchar(12);