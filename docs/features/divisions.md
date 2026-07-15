# Divisions

**Flag:** `divisions` (default off) — env `FLAG_DIVISIONS`, or a `feature_flags` row.

## What it does
Lets a commissioner create named divisions within a competition and assign teams
to them; teams are grouped by division (unassigned bucket last). Grouping is a
pure, tested helper (`app/lib/divisions.ts`).

## Data model
- `app/lib/db/schema/divisions.ts` → `divisions(id, competition_id, name,
  sort_order, created_at)`.
- `teams.division_id` (nullable soft reference) records a team's division.

## Routes
- `/competitions/:id/divisions` — view (anyone) + manage (commissioner/admin:
  create/delete divisions, assign teams). Linked from the competition page when
  the flag is on.

## How to enable / disable
`FLAG_DIVISIONS=on` in `.dev.vars`, or a `feature_flags` row.

## Deferred / notes
- Per-division standings/playoffs consume `teams.division_id`; the standings page
  grouping by division is a follow-up (schedule/standings features).
- Reordering divisions beyond creation order is not built (sort_order defaults to
  creation index).
