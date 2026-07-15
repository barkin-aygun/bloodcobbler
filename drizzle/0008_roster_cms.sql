CREATE TABLE `custom_positions` (
	`id` text PRIMARY KEY NOT NULL,
	`roster_id` text NOT NULL,
	`position` text NOT NULL,
	`cost` integer NOT NULL,
	`qty_max` integer DEFAULT 1 NOT NULL,
	`ma` text DEFAULT '6' NOT NULL,
	`st` text DEFAULT '3' NOT NULL,
	`ag` text DEFAULT '3+' NOT NULL,
	`pa` text,
	`av` text DEFAULT '8+' NOT NULL,
	`skills` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`roster_id`) REFERENCES `custom_rosters`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `custom_rosters` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`reroll_cost` integer DEFAULT 60000 NOT NULL,
	`apothecary` integer DEFAULT true NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL
);
