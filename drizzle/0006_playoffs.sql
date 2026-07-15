CREATE TABLE `playoff_games` (
	`id` text PRIMARY KEY NOT NULL,
	`playoff_id` text NOT NULL,
	`round` integer NOT NULL,
	`match_index` integer NOT NULL,
	`home_team_id` text,
	`away_team_id` text,
	`winner_team_id` text,
	FOREIGN KEY (`playoff_id`) REFERENCES `playoffs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `playoffs` (
	`id` text PRIMARY KEY NOT NULL,
	`competition_id` text NOT NULL,
	`name` text NOT NULL,
	`size` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`competition_id`) REFERENCES `competitions`(`id`) ON UPDATE no action ON DELETE cascade
);
