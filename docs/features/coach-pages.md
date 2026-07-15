# Coach pages

**Flag:** `coachPages` (default off) — env `FLAG_COACH_PAGES`, or a `feature_flags` row.

## What it does
A per-user (coach) profile page aggregating all of that coach's teams across
competitions, with an overall W-D-L record (pure, tested `teamsRecord` helper) and
CTV per team.

## Data model
No new tables — aggregates `teams`, `players`, `matches` by `teams.owner_id`.

## Routes
- `/coaches/:id` — public. Discoverable via a "Coaches" section on the competition
  page (links appear when the flag is on).

## How to enable / disable
`FLAG_COACH_PAGES=on` in `.dev.vars`, or a `feature_flags` row.

## Deferred / notes
- Per-season splits, favourite race, and streaks are follow-ups (helpers exist in
  `app/lib/stats.ts`). Coach = a `users` row.
