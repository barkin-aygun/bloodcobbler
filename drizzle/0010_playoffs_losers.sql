ALTER TABLE `playoff_games` ADD `bracket` text DEFAULT 'winners' NOT NULL;--> statement-breakpoint
ALTER TABLE `playoffs` ADD `losers` integer DEFAULT false NOT NULL;