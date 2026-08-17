CREATE TABLE `sevens_ceremonies` (
	`id` text PRIMARY KEY NOT NULL,
	`match_id` text NOT NULL,
	`team_id` text NOT NULL,
	`route` text NOT NULL,
	`player_id` text NOT NULL,
	`candidate_ids` text DEFAULT '[]' NOT NULL,
	`tier` text NOT NULL,
	`category` text,
	`offers` text DEFAULT '[]' NOT NULL,
	`rerolls` text DEFAULT '[]' NOT NULL,
	`rolled_by_id` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`match_id`) REFERENCES `matches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`player_id`) REFERENCES `players`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`rolled_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sevens_ceremony_match_team` ON `sevens_ceremonies` (`match_id`,`team_id`);