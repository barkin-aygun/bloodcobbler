# Roster management (hire/fire + staff)

**Flag:** `rosterManagement` (default off) — env `FLAG_ROSTER_MANAGEMENT`, or a `feature_flags` row.

## What it does
Between-games team management: hire players (respecting per-position `qty_max` and
the 16-player cap, paid from treasury), fire players (no refund), and buy re-rolls
(double base cost after creation, max 8), assistant coaches, cheerleaders, and an
apothecary (if the team may take one). Costs/limits are a pure, tested helper
(`app/lib/roster-management.ts`).

## Data model
No new tables — mutates the existing `teams` (treasury, rerolls, staff) and
`players` rows.

## Routes
- `/teams/:id/manage` — team owner or commissioner/admin (`canEditTeam`). Linked
  from the team page ("Manage roster") when the flag is on.

## How to enable / disable
`FLAG_ROSTER_MANAGEMENT=on` in `.dev.vars`, or a `feature_flags` row.

## Deferred / notes
- Journeymen, Mighty Blow/skills on hire, star-player-slot limits, and selling
  players are out of scope. Re-roll/staff/player limits follow BB2025 basics.
