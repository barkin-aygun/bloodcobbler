-- Firing a player was a hard DELETE. `player_appearances` cascades from
-- `players`, so it silently took the games that player had appeared in with it,
-- and `match_events.player_id` has no ON DELETE at all, so firing anyone who
-- had ever scored or been hurt would fail outright on a foreign-key error.
--
-- A fired player is kept instead, like a dead or poached one: off the roster,
-- out of Team Value, shirt number back in the pool, record intact. They are NOT
-- bound for the graveyard -- that is for the dead.
--
-- Both columns are nullable and there is nothing to backfill: players fired
-- before this migration were deleted and are not recoverable.
ALTER TABLE `players` ADD `fired_at` integer;--> statement-breakpoint
ALTER TABLE `players` ADD `fired_by_id` text REFERENCES users(id);
