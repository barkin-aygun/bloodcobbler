# Roster & positional CMS

**Flag:** `rosterCms` (default off) — env `FLAG_ROSTER_CMS`, or a `feature_flags` row.

## What it does
An admin CMS to author custom team rosters and their positionals (position, cost,
qty, MA/ST/AG/PA/AV, skills) stored in the DB alongside the vendored reference
data. Admin-only.

## Data model
`app/lib/db/schema/roster-cms.ts` → `custom_rosters(id, name, reroll_cost,
apothecary, created_at)` and `custom_positions(id, roster_id, position, cost,
qty_max, ma, st, ag, pa, av, skills)`.

## Routes
- `/admin/rosters` — admin only (requireAdmin) + `rosterCms` flag: create/delete
  rosters, add/delete positionals.

## How to enable / disable
`FLAG_ROSTER_CMS=on` in `.dev.vars`, or a `feature_flags` row. First user is
seedable as admin (`npm run db:seed:local`).

## Team builder integration
Custom rosters are **selectable in the team builder** (a "Custom rosters" group in
`/teams/new`, shown when the flag is on). A unified resolver
(`app/lib/roster-provider.server.ts` `resolveTeamDef`) returns either the vendored
or a custom roster as one `TeamDefinition`, so draft validation, persistence, the
team page's per-player stats, and CTV (via a reroll-cost override on `computeCtv`)
all work for custom teams.

## Deferred / notes
- Custom rosters have no primary/secondary skill categories yet, so advancement
  skill pickers offer nothing for custom players (characteristic advances still
  work). List views (home/competition CTV) use the vendored reroll cost only; the
  team page uses the resolved custom reroll cost.
