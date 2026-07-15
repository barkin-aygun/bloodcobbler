CREATE TABLE `award_winners` (
	`id` text PRIMARY KEY NOT NULL,
	`season_id` text,
	`category` text NOT NULL,
	`label` text NOT NULL,
	`value` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL
);
