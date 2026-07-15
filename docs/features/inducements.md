# Inducements + petty cash

**Flag:** `inducements` (default off) — env `FLAG_INDUCEMENTS`, or a `feature_flags` row.

## What it does
Lets each coach buy per-game inducements before a fixture is committed, and shows
the underdog's **petty cash** (the Team Value gap). Catalog and costs come from
`app/data/bloodygit/rules/09_inducements.json` (Star Player excluded — separate
feature). Petty-cash and the priceable catalog are a pure, tested helper
(`app/lib/inducements.ts`).

## Data model
`app/lib/db/schema/inducements.ts` → `match_inducements(id, match_id, team_id,
name, cost, qty, created_at)`.

## Routes
- `/matches/:id/inducements` — participating coach (own team) or a commissioner/
  admin (either team). Only while the fixture is not committed. Linked from the
  fixture page when the flag is on.

## How to enable / disable
`FLAG_INDUCEMENTS=on` in `.dev.vars`, or a `feature_flags` row.

## Deferred / notes
- Treasury is **not** debited for inducements yet (recorded only); wiring the spend
  (respecting petty cash first, then treasury) into the commit is a follow-up.
- Star Players as inducements, Special Play card decks, and inducement effects on
  the game are separate/out of scope here.
