-- A league is now addressed by a SLUG on a single origin
-- (bb-league.com/league/<slug>) rather than by the host it was served on.
-- `*.bb-league.com` survives only as a 301 shorthand, so the subdomain label
-- becomes the slug and the `hostname` column goes away entirely.
--
-- The rebuild is the standard SQLite twelve-step: `slug` has to end up NOT NULL
-- (a league without one is unreachable), and SQLite cannot tighten a column in
-- place. Backfill therefore runs BEFORE the swap, while `hostname` still exists.

DROP INDEX `one_league_per_hostname`;--> statement-breakpoint
ALTER TABLE `competitions` ADD `slug` text;--> statement-breakpoint

-- The subdomain label a league answered on becomes its slug, so
-- co.bb-league.com keeps working as /league/co. Hosts with no dot (local dev)
-- use the whole label; leagues that never claimed a host fall back to their name.
UPDATE `competitions` SET `slug` = lower(
  CASE
    WHEN `hostname` IS NOT NULL AND instr(`hostname`, '.') > 1
      THEN substr(`hostname`, 1, instr(`hostname`, '.') - 1)
    WHEN `hostname` IS NOT NULL AND instr(`hostname`, ':') > 1
      THEN substr(`hostname`, 1, instr(`hostname`, ':') - 1)
    WHEN `hostname` IS NOT NULL AND `hostname` <> '' THEN `hostname`
    ELSE replace(replace(replace(`name`, '''', ''), '.', ''), ' ', '-')
  END
);--> statement-breakpoint

-- Anything the derivation could not produce a usable slug for gets a stable one.
UPDATE `competitions` SET `slug` = 'league-' || substr(`id`, 1, 8)
  WHERE `slug` IS NULL OR `slug` = '';--> statement-breakpoint

-- Disambiguate collisions rather than letting the unique index fail the
-- migration and take the deploy down. Losing a league would be worse than an
-- ugly slug, and a commissioner can rename it afterwards.
UPDATE `competitions` SET `slug` = `slug` || '-' || substr(`id`, 1, 6)
  WHERE `rowid` NOT IN (SELECT min(`rowid`) FROM `competitions` GROUP BY `slug`);--> statement-breakpoint

PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_competitions` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`format` text,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`style` text DEFAULT 'elevens' NOT NULL,
	`owner_id` text NOT NULL,
	`settings` text DEFAULT '{}' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);--> statement-breakpoint
INSERT INTO `__new_competitions`
  (`id`, `type`, `format`, `name`, `slug`, `style`, `owner_id`, `settings`, `status`, `created_at`, `updated_at`)
  SELECT `id`, `type`, `format`, `name`, `slug`, `style`, `owner_id`, `settings`, `status`, `created_at`, `updated_at`
  FROM `competitions`;--> statement-breakpoint
DROP TABLE `competitions`;--> statement-breakpoint
ALTER TABLE `__new_competitions` RENAME TO `competitions`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint

-- One league per slug: the slug is how a request picks its league, so a
-- duplicate would be ambiguous. Unconditional now — every league has one.
CREATE UNIQUE INDEX `one_league_per_slug` ON `competitions` (`slug`);
