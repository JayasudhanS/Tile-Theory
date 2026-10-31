CREATE TABLE `panorama_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`room_id` text NOT NULL,
	`attempt` integer DEFAULT 1 NOT NULL,
	`status` text DEFAULT 'running' NOT NULL,
	`failure_category` text,
	`error` text,
	`provider` text,
	`model` text,
	`prompt_version` text NOT NULL,
	`prompt` text,
	`params` text DEFAULT '{}' NOT NULL,
	`analysis` text,
	`validation` text,
	`timings` text DEFAULT '{}' NOT NULL,
	`usage` text,
	`cost_usd` real,
	`pano_key` text,
	`rating` integer,
	`feedback` text,
	`rated_by` text,
	`created_at` text NOT NULL,
	`finished_at` text
);
--> statement-breakpoint
CREATE INDEX `panorama_runs_room_idx` ON `panorama_runs` (`room_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `showroom_rooms` ADD `stage` text;