# Schedule editor

**Flag:** `scheduleEditor` (default off) — env `FLAG_SCHEDULE_EDITOR`, or a `feature_flags` row.

## What it does
Commissioner/admin editor for a competition's fixtures organized by round/week:
move a fixture to another round (rearrange weeks), undo (delete) a non-committed
fixture, and add/re-pair a fixture between any two teams (round optional). Byes
per round (teams entered but not playing) are computed and shown. Round grouping
+ bye detection is a pure, tested helper (`app/lib/schedule-editor.ts`).

## Data model
No new tables — uses `matches.round` and existing match rows.

## Routes
- `/competitions/:id/schedule` — commissioner/admin only. Linked from the
  competition page (staff) when the flag is on.

## How to enable / disable
`FLAG_SCHEDULE_EDITOR=on` in `.dev.vars`, or a `feature_flags` row.

## Deferred / notes
- Committed fixtures can't be moved/deleted here (edit results via the wizard).
- Auto-generated round-robin still lives on the competition page ("Generate
  round-robin"); this editor refines it. Swiss/seeded pairing is separate.
