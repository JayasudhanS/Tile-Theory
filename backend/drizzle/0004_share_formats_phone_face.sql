ALTER TABLE `products` ADD `face_shows` text DEFAULT 'single' NOT NULL;--> statement-breakpoint
ALTER TABLE `shares` ADD `format` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `shares` ADD `sales_name` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `shares` ADD `sales_phone` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `phone` text DEFAULT '' NOT NULL;