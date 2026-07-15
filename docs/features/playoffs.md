# Playoffs

**Flag:** `playoffs` (default off) — env `FLAG_PLAYOFFS`, or a `feature_flags` row.

## What it does
Single-elimination brackets seeded automatically from a competition's standings.
Choose size (2/4/8/16) and seed source (top of table, or bottom half — enabling
multiple playoffs from one season). Standard seeding (`seedOrder`, e.g. 1v8/4v5/…)
is a pure, tested helper (`app/lib/playoffs.ts`). Setting a game's winner advances
them to the next round automatically.

## Data model
`app/lib/db/schema/playoffs.ts` → `playoffs(id, competition_id, name, size)` and
`playoff_games(id, playoff_id, round, match_index, home_team_id, away_team_id,
winner_team_id)`.

## Routes
- `/competitions/:id/playoffs` — view (anyone) + manage (commissioner/admin:
  create bracket, set winners, delete). Linked from the competition page when the
  flag is on.

## How to enable / disable
`FLAG_PLAYOFFS=on` in `.dev.vars`, or a `feature_flags` row.

## Deferred / notes
- Losers/consolation brackets are not built (single-elim only). Playoff games are
  tracked in the bracket, not as full match fixtures (no roster development).
- Manual seed editing (drag/override) beyond auto-seed is a follow-up.
