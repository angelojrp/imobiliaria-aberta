ALTER TABLE `offers` ADD `available` boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `offers` ADD `availability_checked_at` datetime(3);