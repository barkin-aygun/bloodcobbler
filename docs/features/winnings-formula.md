# Full winnings / Dedicated Fans formula

**Flag:** `winningsFormula` (default off) — env `FLAG_WINNINGS_FORMULA`, or a `feature_flags` row.

## What it does
Replaces the simplified winnings (`D6 × 10,000`) with a Dedicated-Fans formula:
`winnings = (D6 + Dedicated Fans) × 10,000` per team, applied at commit. Flag off
⇒ legacy behaviour unchanged. The gold calc is a pure, tested helper
(`app/lib/winnings.ts`); `buildCommitPlan` takes an injected `winningsGold` fn so
the pure engine stays flag-agnostic and the server supplies the formula.

## Data model
Adds `teams.dedicated_fans` (integer, default 1). No new table.

## Routes
None of its own — it changes the commit path (`confirmStaged`/`overrideCommit`/
`editCommitted` accept a `winningsFormula` flag, resolved by the fixture routes).

## How to enable / disable
`FLAG_WINNINGS_FORMULA=on` in `.dev.vars`, or a `feature_flags` row.

## Deferred / notes
- The wizard's live preview still shows D6×10k (Dedicated Fans is server-side);
  the committed value uses the formula.
- Editing `dedicated_fans` (win/lose adjustments, cap 1..6) is a follow-up; the
  column defaults to 1. Formula is an approximation — refine vs the printed table.
