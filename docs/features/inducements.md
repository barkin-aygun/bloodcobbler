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

## Treasury / petty cash
Purchases now **debit treasury**. Petty cash (the underdog's TV gap) is spent
first and is free; only spend beyond the allowance touches treasury (pure
`inducementTreasuryDelta`, shared with star-player hires via the same petty-cash
pool in `app/lib/pregame.server.ts`). Removing an item refunds the treasury
portion. Adding is blocked when treasury can't cover the over-allowance amount.

## Deferred / notes
- Special Play card decks (Dirty Tricks / Magic Items / Prayers) and in-game
  inducement effects are out of scope here.
