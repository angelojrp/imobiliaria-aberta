ALTER TABLE `contacts` ADD `email` varchar(254);--> statement-breakpoint
ALTER TABLE `contacts` ADD `confirmation_sent_at` datetime(3);--> statement-breakpoint
CREATE INDEX `contacts_email_idx` ON `contacts` (`email`);