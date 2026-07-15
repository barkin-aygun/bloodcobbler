# Star Players (as inducements)

**Flag:** `starPlayers` (default off) — env `FLAG_STAR_PLAYERS`, or a `feature_flags` row.

## What it does
Lets a coach hire eligible Star Players for a fixture (before commit). Eligibility
and cost come from `star_players.json` via a pure, tested helper
(`app/lib/star-players.ts`): a star is offered only if the team definition is in
the star's `eligible_teams` (or the list is empty).

## Data model
`app/lib/db/schema/star-players.ts` → `match_star_players(id, match_id, team_id,
name, cost, created_at)`.

## Routes
- `/matches/:id/star-players` — participating coach (own team) or commissioner/
  admin. Only pre-commit. Linked from the fixture page when the flag is on.

## How to enable / disable
`FLAG_STAR_PLAYERS=on` in `.dev.vars`, or a `feature_flags` row.

## Treasury / petty cash
Hires now **debit treasury**, sharing the petty-cash pool with inducements
(underdog's petty cash spent first, then treasury; see inducements.md and
`app/lib/pregame.server.ts`). Removing a hire refunds the treasury portion.

## Deferred / notes
- The "big guy" roster-slot limit and star-specific special rules are out of
  scope; this records the hire (name + cost) + the money.
