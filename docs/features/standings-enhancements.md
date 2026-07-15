# Standings enhancements

**Flag:** `standingsEnhancements` (default off) — env `FLAG_STANDINGS_ENHANCEMENTS`, or a `feature_flags` row.

## What it does
When on, standings use **configurable points** (win/draw/loss) and tiebreakers, and
highlight **playoff contention** (top N bold/green) and **eliminated** teams
(struck-through — can't mathematically reach the cutoff given remaining games). A
commissioner sets win/draw/loss + playoff spots on the competition page. Flag off ⇒
the default win 3 / draw 1 / loss 0, TD-diff tiebreak, no highlights.

## Data model
No new tables — config lives in `competitions.settings.standings`
(`{ win, draw, loss, tiebreakers, playoffSpots }`). Pure, tested engine changes in
`app/lib/standings.ts` (`computeStandings(config)`, `annotateContention`).

## Routes
No new routes — the competition page (`/competitions/:id`) reads the config,
annotates, renders highlights, and shows a staff settings form.

## How to enable / disable
`FLAG_STANDINGS_ENHANCEMENTS=on` in `.dev.vars`, or a `feature_flags` row.

## Deferred / notes
- Head-to-head tiebreaker is not implemented (tdDiff/tdFor/wins are). Tiebreaker
  ordering isn't editable in the UI yet (defaults applied); win/draw/loss + playoff
  spots are.
