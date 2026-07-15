# Awards

**Flag:** `awards` (default off) — env `FLAG_AWARDS`, or a `feature_flags` row.

## What it does
An `/awards` page deriving awards from stats: Golden Boot (most touchdowns), Most
Brutal (most casualties), MVP of MVPs, and Coach of the Season (most wins) — from
the pure stats helpers (`tallyPlayerEvents`, `teamsRecord`). The live compute is
shown as "current standings"; an admin can **Finalize** a season (or all-time) to
persist those winners into a **roll of honour** that then shows the history.

## Data model
`app/lib/db/schema/awards.ts` → `award_winners(id, season_id, category, label,
value, created_at)` — populated on finalize (null `season_id` = all-time). Live
compute reads `match_events`, `players`, `teams`, `users`, `matches`.

## Routes
- `/awards` — public; an "Awards" nav link appears when the flag is on.

## How to enable / disable
`FLAG_AWARDS=on` in `.dev.vars`, or a `feature_flags` row.

## Per-season scoping
A **Season** selector scopes all awards to a season's `season_id` matches (or
all-time), sharing the stats `seasonSelectOptions` helper.

## Persisted awards
Admins (`requireAdmin`) finalize the current compute for the selected season into
`award_winners` (re-finalizing replaces that season's rows). The roll of honour
lists persisted winners by season. Live compute stays the source at finalize time.

## Deferred / notes
- Ties break by first-found.
