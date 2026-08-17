# Feature conventions

Every backlog feature is built **self-contained, flagged, and documented** so it
can be shipped, reverted, or toggled on its own.

The **[eternal league](eternal-league.md)** is the exception: it is the product
itself rather than a feature, so it has no flag and cannot be turned off. Start
there for how the league, the ladder and CTV comparison fit together.

**[Team styles — 11s and Sevens](sevens.md)** is the same kind of exception:
every team has a style, so there is nothing to toggle. Read it before touching
the roster engine — its numbers are provisional pending the Third Season Death
Zone, and are deliberately confined to one file.

## The five things each feature owns

1. **A flag** — one entry in `app/lib/flags.ts` (`FLAGS` registry). Gate the
   feature's routes, nav, loaders, and actions on it.
2. **A schema file** — `app/lib/db/schema/<feature>.ts`, re-exported by the barrel
   `app/lib/db/schema/features.ts`. Use **relative** imports (not `~/`) so
   drizzle-kit can bundle it. Core tables live in `app/lib/db/schema.ts`.
3. **A migration** — generated with `npx drizzle-kit generate --name <feature>`
   after adding/altering the schema file, then applied with
   `npm run db:migrate:local`.
4. **Routes** — `app/routes/<feature>*.tsx`, registered in `app/routes.ts`, each
   gating on the flag.
5. **A doc** — `docs/features/<feature>.md` following the template below.

## Flag API

```ts
import { isEnabled, resolveFlags } from "~/lib/flags.ts";        // pure, sync
import { requireFlag, resolveServerFlags } from "~/lib/flags.server.ts"; // DB-aware
import { useFlag } from "~/lib/use-flags.ts";                    // client hook
```

- Resolution order: **DB row (`feature_flags`) > env var (`FLAG_<NAME>`) > default**.
- Server route gate: `await requireFlag("inducements", env, db);` (404 if off).
- Client gate: `const on = useFlag("inducements");` (from the root loader's map).
- Env override example: set `FLAG_INDUCEMENTS=on` in `.dev.vars`.
- Runtime override: insert/update a `feature_flags` row `{ name, enabled }`.

A **new** flag defaults **off**, so adding a feature never changes existing
behaviour until you opt in. Features the eternal league depends on are the
exception and ship **on** — `rosterManagement`, `editCascade`, `statEvents`,
`statsViews`, `coachPages` — because a league whose whole point is progression
cannot hide the progression UI behind a flag. Each is annotated in
`app/lib/flags.ts` with why.

## Doc template

```md
# <Feature name>

**Flag:** `<flagName>` (default off) — env `FLAG_<NAME>`, or a `feature_flags` row.

## What it does
<one paragraph>

## Data model
<tables/columns added, in app/lib/db/schema/<feature>.ts>

## Routes
<route paths + who can access them>

## How to enable / disable
Set `FLAG_<NAME>=on|off` in `.dev.vars`, or upsert a `feature_flags` row.

## Deferred / notes
<edge cases, follow-ups>
```
