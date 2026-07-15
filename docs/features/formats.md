# Competition formats (labels)

**Flag:** none (always on; it's a plain label).

## What it does
Tags a competition with a **format label** (Majors, Minors, Dungeon Bowl, Sevens,
Tournament, League, Exhibition, Other) for grouping/filtering competitions and
stats. **Labels only** — no rules-engine variants; the label carries no gameplay
meaning.

## Data model
Uses the existing `competitions.format` text column (no migration). Values come
from `app/lib/formats.ts` `FORMAT_LABELS` (or free text).

## Routes
- `/competitions/new` — a Format select (from `FORMAT_LABELS`).
- `/competitions/:id` — shows the format label.

## How to enable / disable
Always available. To change the options, edit `FORMAT_LABELS`.

## Deferred / notes
- Stats grouping by format is consumed by the stats-views feature (Phase 5).
- Editing a competition's format post-create is part of the schedule/admin work.
