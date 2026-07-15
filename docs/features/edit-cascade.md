# Commissioner-edit cascade policy

**Flag:** `editCascade` (default off) — env `FLAG_EDIT_CASCADE`, or a `feature_flags` row.

## What it does
Refines editing of **committed** games so downstream development isn't corrupted:
- If the edited game is the **latest** committed game touching either team, do a
  clean **reverse-and-reapply** (the existing default).
- Otherwise **grandfather**: keep already-earned advancements, apply only the SPP
  **difference** (new − old) as a forward correction plus the winnings/score
  change, and flag any player now **over-budget** (advancement SPP > their SPP).
- Editing a game that **killed** a player requires an extra confirmation checkbox.

Flag off ⇒ every committed edit uses the clean reverse (unchanged behaviour). The
decision logic (`editStrategy`, `grandfatherSppDeltas`, `priorKilledPlayerIds`,
`isOverBudget`) is pure and unit-tested (`app/lib/postgame/cascade.ts`).

## Data model
No new tables. Uses the stored `match.commit_plan` event; a grandfathered edit
records a synthesized net plan (SPP/winnings deltas) so it stays reversible, plus
a `match.reopened` audit event with `grandfathered: true` + warnings.

## Routes
No new routes — changes `/matches/:id/report` (edit mode): it detects
latest-vs-not, gates on the killed confirmation, and calls `grandfatherEdit` or
`editCommitted` accordingly.

## How to enable / disable
`FLAG_EDIT_CASCADE=on` in `.dev.vars`, or a `feature_flags` row.

## Deferred / notes
- Grandfather keeps the original game's injuries as-is (only SPP/score/winnings
  are corrected). "Player since replaced" detection is a warning-only heuristic.
- Automatic budget rebalancing (refunding an over-budget advancement) is left to
  the commissioner.
