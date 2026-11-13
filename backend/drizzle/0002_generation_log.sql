CREATE TABLE `generation_log` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `generation_log_time_idx` ON `generation_log` (`created_at`);