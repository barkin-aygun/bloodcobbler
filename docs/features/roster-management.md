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

## Authorization
`canEditTeamRoster(ctx, team, teamCompetitionIds)` (pure, unit-tested) = admin;
the team's owner (coach); or a **commissioner of any competition the team is
entered in**. A team's roster is singular/global, so a commissioner's edit applies
team-wide. Enforced server-side in the `/teams/:id/manage` loader + action (all
hire/fire/staff/treasury/re-roll mutations). Coaches stay limited to their own
teams; a commissioner of a *different* event cannot edit.

## Routes
- `/teams/:id/manage` — owner, admin, or the team's-event commissioner. Linked
  from the team page ("Manage roster") when the flag is on — the affordance now
  surfaces for commissioners of the team's competition, not only the owner.

## How to enable / disable
`FLAG_ROSTER_MANAGEMENT=on` in `.dev.vars`, or a `feature_flags` row.

## Deferred / notes
- Journeymen, Mighty Blow/skills on hire, star-player-slot limits, and selling
  players are out of scope. Re-roll/staff/player limits follow BB2025 basics.
