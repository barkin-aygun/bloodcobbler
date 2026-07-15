# Stat-event tracking + matches-played

**Flag:** `statEvents` (default off) — env `FLAG_STAT_EVENTS`, or a `feature_flags` row.

## What it does
When on, the commit path records a **player appearance** for every available,
living player on both rosters (pure `playedInGame` rule), driving **matches
played per player** (shown on the team page). Also reserves extended stat-event
types (catch, foul, ejection, crowd push) in the event vocabulary for granular
recording. SPP-earning events are already logged by the report.

## Data model
`app/lib/db/schema/stat-events.ts` → `player_appearances(id, match_id, player_id,
created_at)` unique on `(match_id, player_id)` (idempotent across re-commits).
Vocabulary additions in `app/lib/db/events.ts`.

## Routes
No new routes. Appearances are written by the commit path (`confirmStaged`/
`overrideCommit`/`editCommitted` take a `statEvents` flag). Team page shows an
"MP" column when the flag is on.

## How to enable / disable
`FLAG_STAT_EVENTS=on` in `.dev.vars`, or a `feature_flags` row.

## Deferred / notes
- The wizard UI for tagging catch/foul/ejection/crowd-push per player is not built
  yet (the vocabulary + append-only log support it). Deflections are already an
  SPP event.
