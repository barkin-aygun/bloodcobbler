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

## Deferred / notes
- Custom rosters are **not yet selectable in the team builder** (which uses the
  vendored `getTeam` data). Wiring custom rosters into team creation + validation
  is a follow-up.
