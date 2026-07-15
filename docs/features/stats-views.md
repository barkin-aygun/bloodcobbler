# Stats views

**Flag:** `statsViews` (default off) — env `FLAG_STATS_VIEWS`, or a `feature_flags` row.

## What it does
A `/stats` page with player leaderboards (top scorers, most casualties, most MVPs)
aggregated from the append-only match-event log across all competitions, with a
**format filter** (competition `format` label). Aggregation + head-to-head are
pure, tested helpers (`app/lib/stats.ts`).

## Data model
No new tables — reads `match_events`, `matches`, `players`, `teams`,
`competitions.format`.

## Routes
- `/stats` — public; a "Stats" nav link appears when the flag is on.

## How to enable / disable
`FLAG_STATS_VIEWS=on` in `.dev.vars`, or a `feature_flags` row.

## Racial + streaks
The `/stats` page now shows a **By race** W-D-L breakdown (by team definition) and
**current streaks** (runs of 2+ wins/losses), both pure/tested (`racialRecords`,
`resultsForTeam` + `currentStreak`). Head-to-head (`headToHead`) is available as a
helper for future per-matchup views.

## Deferred / notes
- Per-season vs all-time is approximated by the format filter + all-time totals; a
  first-class Season model is the seasons feature. Matches-played comes from the
  statEvents feature.
