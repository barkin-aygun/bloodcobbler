# Seasons

**Flag:** `seasons` (default off) — env `FLAG_SEASONS`, or a `feature_flags` row.

## What it does
A competition runs one or more **seasons**. Fixtures (and divisions) are scoped to
a season, so standings and the schedule reset per season. One season is **current**
— new fixtures/divisions attach to it. The competition page gets a season selector;
standings + fixtures filter to the selected (or current) season. Flag off ⇒
`season_id` stays null and everything is one implicit season (unchanged behaviour).

## Data model
- `app/lib/db/schema/seasons.ts` → `seasons(id, competition_id, name, sort_order,
  is_current, created_at)`.
- `matches.season_id` (nullable) — a fixture's season.
- `divisions.season_id` (nullable) — a division's season ("assignable each season").

## Routes
- `/competitions/:id/seasons` — view + manage (commissioner/admin: create, set
  current, delete). Linked from the competition page (flag on).
- `/competitions/:id?season=<id>` — the competition page scopes standings/fixtures
  to the chosen season.

## How to enable / disable
`FLAG_SEASONS=on` in `.dev.vars`, or a `feature_flags` row.

## Deferred / notes
- Stats views (`/stats`) still aggregate by the competition `format` label /
  all-time; scoping the stats/awards pages to a specific season is a follow-up
  (the `season_id` on matches makes it possible). Divisions carry `season_id`
  (new divisions attach to the current season); the divisions page's per-season
  filtering UI is a light follow-up.