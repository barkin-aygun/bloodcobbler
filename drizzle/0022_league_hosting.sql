DROP INDEX `one_eternal_league`;--> statement-breakpoint
ALTER TABLE `competitions` ADD `hostname` text;--> statement-breakpoint
ALTER TABLE `competitions` ADD `style` text DEFAULT 'elevens' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `one_league_per_hostname` ON `competitions` (`hostname`) WHERE "competitions"."hostname" is not null;