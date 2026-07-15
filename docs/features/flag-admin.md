# Feature-flag admin UI

**Flag:** none (admin-only meta-control; not itself flag-gated).

## What it does
An admin page (`/admin/flags`) listing every feature flag with its description,
built-in default, env-var value, DB override, and resolved state. Admins can
toggle a feature **on/off at runtime** (writes a `feature_flags` DB row) or
**clear** the override (fall back to env → default) — the in-app "turn things
off" control, no redeploy/env editing needed.

## Data model
Uses the existing `feature_flags` table (foundation). No new tables.

## Routes
- `/admin/flags` — admin only (`requireAdmin`). A "Flags" nav link shows for admins.

## How to enable / disable
Always available to admins. First user is seedable as admin
(`npm run db:seed:local`).

## Notes
- Resolution order is DB override > `FLAG_<NAME>` env var > default; the page shows
  each source so it's clear why a flag is on/off.
