CREATE TABLE `advancement_rolls` (
	`id` text PRIMARY KEY NOT NULL,
	`player_id` text NOT NULL,
	`type` text NOT NULL,
	`category` text NOT NULL,
	`offers` text DEFAULT '[]' NOT NULL,
	`rerolls` text DEFAULT '[]' NOT NULL,
	`spp_cost` integer NOT NULL,
	`adv_number` integer NOT NULL,
	`rolled_by_id` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`player_id`) REFERENCES `players`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`rolled_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `advancement_roll_player` ON `advancement_rolls` (`player_id`);