-- Anyone signed in may create a league (it is a row, not a deploy), so what is
-- rationed is how many: two each by default, raised per-user by an admin from
-- /admin/users. Admins ignore the column entirely — see app/lib/leagues.ts.
ALTER TABLE `users` ADD `league_limit` integer DEFAULT 2 NOT NULL;
