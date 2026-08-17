ALTER TABLE `teams` ADD `founded_ctv` integer;--> statement-breakpoint
ALTER TABLE `teams` ADD `retired` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `one_eternal_league` ON `competitions` (`type`) WHERE "competitions"."type" = 'eternal';
