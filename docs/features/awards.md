# Awards

**Flag:** `awards` (default off) — env `FLAG_AWARDS`, or a `feature_flags` row.

## What it does
An `/awards` page deriving season/all-time awards from stats: Golden Boot (most
touchdowns), Most Brutal (most casualties), MVP of MVPs, and Coach of the Season
(most wins). All derived from the same pure stats helpers (`tallyPlayerEvents`,
`teamsRecord`) — no stored award state.

## Data model
No new tables — reads `match_events`, `players`, `teams`, `users`, `matches`.

## Routes
- `/awards` — public; an "Awards" nav link appears when the flag is on.

## How to enable / disable
`FLAG_AWARDS=on` in `.dev.vars`, or a `feature_flags` row.

## Per-season scoping
A **Season** selector scopes all awards to a season's `season_id` matches (or
all-time), sharing the stats `seasonSelectOptions` helper.

## Deferred / notes
- Ties break by first-found. Persisted/historical award winners are a follow-up
  (currently recomputed live).
