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

## Per-season scoping
`/stats` (and `/awards`) have a **Season** selector (across competitions, labeled
"Competition — Season", present when any seasons exist). Selecting a season scopes
all leaderboards/racial/streaks (and awards) to that season's `season_id` matches;
"All-time" aggregates everything. Uses the shared `seasonSelectOptions` helper.

## Head-to-head
`/head-to-head` (linked from `/stats`): pick two teams and see their record against
each other — games, W-D-L, touchdowns, and casualties inflicted. Record + TDs come
from the pure/tested `headToHeadDetail`; casualties are counted from the
`player.casualty` events in those games by the inflicting player's team.

## Deferred / notes
- Matches-played comes from the statEvents feature. Coach-vs-coach head-to-head
  reuses the same helper over a coach's team ids (team-vs-team shipped).
