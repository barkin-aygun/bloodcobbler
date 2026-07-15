# Playoffs

**Flag:** `playoffs` (default off) — env `FLAG_PLAYOFFS`, or a `feature_flags` row.

## What it does
Single-elimination brackets seeded automatically from a competition's standings.
Choose size (2/4/8/16) and seed source (top of table, or bottom half — enabling
multiple playoffs from one season). Standard seeding (`seedOrder`, e.g. 1v8/4v5/…)
is a pure, tested helper (`app/lib/playoffs.ts`). Setting a game's winner advances
them to the next round automatically.

## Seeding + brackets
- **Automatic** seeding from standings — top of table, or **bottom half** (so you
  can run several playoffs from one season).
- **Manual** seeding — create an empty bracket and assign each round-1 slot's team.
- **Mode**: single elimination; single + a **consolation (losers) bracket**
  (round-1 losers get a second bracket); or **double elimination** — the losers
  bracket winner meets the winners champion in a **grand final**.

## Data model
`app/lib/db/schema/playoffs.ts` → `playoffs(id, competition_id, name, size,
losers, grand_final)` and `playoff_games(id, playoff_id, bracket, round,
match_index, home_team_id, away_team_id, winner_team_id)`. `bracket` is
`winners` / `losers` / `final`.

## Routes
- `/competitions/:id/playoffs` — view (anyone) + manage (commissioner/admin:
  create bracket, seed slots, set winners, delete). Linked from the competition
  page when the flag is on.

## How to enable / disable
`FLAG_PLAYOFFS=on` in `.dev.vars`, or a `feature_flags` row.

## Deferred / notes
- Playoff games are tracked in the bracket, not as full match fixtures (no roster
  development).
- Double-elim gives the losers-bracket champion a grand-final shot at the title.
  The losers bracket seeds from round-1 winners-bracket losers (a simplified
  double-elim); routing every middle-round loser through the full standard
  losers-bracket ladder is a further refinement.
