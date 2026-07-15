# Feature flags (foundation)

**Flag:** n/a — this *is* the flag system.

## What it does
A typed registry (`app/lib/flags.ts`) of every backlog feature, each with a
built-in default. `isEnabled(flag, env, overrides)` resolves a flag using
**DB override > `FLAG_<NAME>` env var > default**. The root loader resolves the
whole map once per request and passes it to the client (`useFlag`).

## Data model
`app/lib/db/schema/feature-flags.ts` → `feature_flags(name PK, enabled, updated_at)`.
A row overrides the env/default for that flag at runtime (a future admin toggle
page writes these). No row ⇒ env/default applies.

## Routes
None. Server gating: `requireFlag(flag, env, db)` (`app/lib/flags.server.ts`).
Client gating: `useFlag(flag)` (`app/lib/use-flags.ts`).

## How to enable / disable
- Env: set `FLAG_<NAME>` (e.g. `FLAG_INDUCEMENTS=on`) in `.dev.vars`.
- Runtime: upsert a `feature_flags` row, e.g.
  `INSERT INTO feature_flags (name, enabled) VALUES ('inducements', 1)
   ON CONFLICT(name) DO UPDATE SET enabled = 1;`

## Deferred / notes
- An admin UI to toggle rows is not built yet; the table + resolver are ready.
- `FLAG_<NAME>` mapping: camelCase → UPPER_SNAKE (`starPlayers` → `FLAG_STAR_PLAYERS`).
