# Bloodcobbler

A tracker for one Blood Bowl (BB2025) league that **never ends**.

Bring a team at whatever progression you already play at, challenge anyone in
the league, and every touchdown, casualty, skill and niggle is kept for as long
as the team lasts. Sign in with Discord.

## What an eternal league is

There are no seasons, rounds, fixtures, divisions or playoffs. Instead:

- **A coach keeps many teams.** Running several at once is the normal case.
- **Any team may play any other, at any time.** You record a game after you have
  played it, rather than waiting for a fixture to come round.
- **Teams join at any progression.** Draft a rookie side against the 1M budget,
  or register the veteran squad you already own — skills, stat increases,
  niggles, treasury and all. There is no budget on registration, because those
  advancements were *earned* rather than bought.
- **Current Team Value is the comparison.** Rather than segregating teams by
  strength, every pairing is legal and the CTV gap is paid to the underdog as
  petty cash (the BB2025 rule).
- **Teams retire rather than disappear.** A retired team keeps its full history
  but drops off the ladder.
- **Two games, one league.** A team is drafted for either eleven-a-side or
  **Blood Bowl Sevens** (600k, 7–11 players, max four non-Linemen, and no SPP —
  one player gains a random skill after each game instead). The two never play
  each other, so each has its own ladder. See
  [`docs/features/sevens.md`](docs/features/sevens.md), whose numbers are
  provisional pending the Third Season Death Zone.

Because teams play unequal numbers of games, the **ladder ranks by points per
game**, not cumulative points — otherwise it would just rank whoever turns up
most. A team is listed but *provisional* until it has played five games.

See [`docs/features/eternal-league.md`](docs/features/eternal-league.md) for the
design and the reasoning behind each of those choices.

## Status

The end-to-end loop works: register or draft a team → challenge anyone →
file a guided post-game report → the opponent confirms → the engine develops
both rosters on commit → spend banked SPP in team management.

- ✅ Vendored BB2025 reference data (31 teams, 109 skills, 63 star players)
- ✅ Pure-TypeScript rules engine: SPP, spend-SPP advancement, characteristic
  caps, injuries, roster legality, Team Value
- ✅ React Router v7 on Cloudflare Workers, D1 + Drizzle, better-auth (Discord),
  three-tier server-side authorization
- ✅ The eternal league: ladder, open challenges, register-at-any-progression,
  team retirement
- ✅ Both team styles: 11s and Blood Bowl Sevens, with per-style ladders
- ✅ Confirm-to-commit post-game wizard (SPP, MVP, injuries, winnings) and
  spend-SPP advancement in team management
- ⬜ Inducements/star players (built, flagged off), full winnings formula
- ⬜ Durable Object live match session

What is planned and what is waiting on what lives in
[`docs/tracker.md`](docs/tracker.md).

## Stack

Full TypeScript on Cloudflare:

| Layer      | Choice |
|------------|--------|
| App        | React Router v7 (framework mode) + Tailwind, on Cloudflare Workers |
| Database   | Cloudflare D1 (SQLite) + Drizzle ORM |
| Live sync  | One Durable Object per match (WebSockets + Hibernation) — later |
| Auth       | better-auth, Discord OAuth only, httpOnly cookie sessions |
| Hosting    | Cloudflare Workers (app + DOs + D1 + Cron Triggers) |

The **rules engine** (`app/lib/rules/`) is pure functions with no I/O, imported
both server-side (authoritative) and client-side (instant previews). Match
results are non-forgeable: clients send raw events, the server computes SPP, and
the opposing coach confirms before anything commits permanently.

## Layout

```
app/
  data/
    bloodygit/          # vendored reference data (do not hand-edit; see below)
    schema.ts           # Zod schemas + typed loaders (TEAMS, SKILLS, STAR_PLAYERS)
  lib/
    eternal.ts          # the ladder, CTV matchups, petty cash, fielding (pure)
    eternal.server.ts   # the singleton league + one league-wide snapshot read
    registration.ts     # declaring an already-developed squad (pure)
    rules/              # the BB2025 rules engine (pure TS)
      spp.ts            # SPP awards + advancement thresholds
      advancement.ts    # advancement costs, value, characteristic caps
      injury.ts         # lasting-injury effects
      roster.ts         # roster legality, draft budget, Team Value
scripts/
  sync-data.ts          # re-vendor data from ../bloodygit and re-validate
```

## Reference data

Canonical game data is vendored from the sibling
[`bloodygit`](../bloodygit) repo (the BB2025 *match engine*). It is copied and
committed, not fetched at runtime, so an upstream change lands here as a
reviewed diff. Re-sync with:

```bash
npm run sync-data                        # from ../bloodygit/data
BLOODYGIT_DATA=/path/to/data npm run sync-data
```

## Commands

```bash
npm install
npm run dev                 # React Router + Workers dev server (http://localhost:5173)
npm test                    # rules engine, ladder, registration, authz, CTV
npm run typecheck           # route typegen + both tsconfig projects

# Database (Cloudflare D1 + Drizzle), local only — no Cloudflare account needed
npm run db:generate         # regenerate SQL migrations from app/lib/db/schema.ts
npm run db:migrate:local    # apply migrations to the local D1 (.wrangler/state)
npm run db:seed:demo        # 2 leagues: 8 FUMBBL 11s squads + 2 Sevens sides
npm run db:seed:local       # promote a user to admin (see scripts/seed-local.ts)

# Deploy (needs a Cloudflare account) — see docs/deploy.md
npm run cf:login            # authorise wrangler
npm run deploy              # build + deploy the production Worker
npm run db:migrate:remote   # apply migrations to the production D1
```

## Hosting and leagues

The whole app — server, client assets and database — is one Cloudflare Worker
plus one D1 database, and that single Worker serves **every league**. The
request's host picks which one: `co.bb-league.com` and `co-sevens.bb-league.com`
are separate leagues with their own teams, ladders and commissioners, while the
apex `bb-league.com` serves a directory of them all. A coach's Discord sign-in
works across all of them; a team belongs to exactly one.

A league declares which game it plays (11s or Sevens) as a column its
**commissioner** sets at `/league/settings`. It is never inferred from the
subdomain name — a community may name its addresses anything, so the name is an
address, not a fact about the rules. Every team created in a league inherits it.

[`docs/deploy.md`](docs/deploy.md) is the full runbook.

To play the demo locally:

```bash
npm run db:migrate:local
npm run db:seed:demo
npm run dev                 # then open /login (DEV_AUTH=true) and pick a persona
```

### Demo layout (from `npm run db:seed:demo`)

Deterministic and idempotent:

- **The four DEV_AUTH personas, all of whom own teams** — Cyrus also commissions
  the league and Ada is also the global admin.
- **Eight eleven-a-side teams split 3-2-2-1** (Grishnak 3, Helga 2, Cyrus 2,
  Ada 1), because one coach running several teams is the normal case here, not
  an edge case.
- **Two Blood Bowl Sevens sides** (Grishnak and Helga, ~520k each), drafted
  from scratch under the Sevens rules — the FUMBBL exports are all 11s squads,
  and without these the 7s ladder would be empty.
- **Two leagues**, because a league plays one game: an eleven-a-side one at
  `http://localhost:5173` and a Sevens one at `http://sevens.localhost:5173`
  (`*.localhost` resolves to 127.0.0.1, so both work with no hosts-file edit).
- **No games played.** Every squad arrives already developed, which is exactly
  the "register a team at any progression" case — CTV runs 1,060k to 1,540k, so
  the ladder starts all-provisional and the underdog maths has real gaps to show.
- The squads are **real teams exported from [FUMBBL](https://fumbbl.com)**
  (see [`app/data/fumbbl/README.md`](app/data/fumbbl/README.md)) rather than
  generated, so roster shapes are lived-in: 51 of the 93 players carry earned
  skills, 5 carry injuries, and position counts are lopsided the way real teams
  are. They are imported through the same `buildRegistration` path a coach uses,
  so the seed cannot create a team a human could not.

FUMBBL runs **BB2020** and this app is **BB2025**, which tightened several
positional limits (Gutter Runners went 0-4 → 0-2, and so on). The importer
releases the least-developed players in any over-quota position, signs linemen if
that drops a squad under eleven, and **prints every such change** — it never
adjusts a roster silently.

The seed uses `INSERT OR IGNORE` with fixed ids, so re-running it is safe — but
it will not *update* rows that already exist. Clear the `demo-` rows first if you
want a changed seed applied to an older database.

### Four demo personas (DEV_AUTH login picker)

`/login` shows four fixed accounts you can switch between:

| Persona | Role | Can do |
|---------|------|--------|
| **Ada (Admin)** | global admin + 1 team | anything, anywhere |
| **Cyrus (Commissioner)** | commissions the league + 2 teams | edit/override any game in it |
| **Grishnak (Coach A)** | 3 teams | challenge anyone, file reports |
| **Helga (Coach B)** | 2 teams | confirm filed results |

Once signed in, the user name at the top-right becomes a **persona switcher**
(dev builds only), gated entirely on `DEV_AUTH`.

### Try the loop

1. **Sign in as Coach A** → **Challenge a team**. Nothing is scheduled — there
   are no fixtures — so pick one of Grishnak's three sides and any opponent.
   Opponents are listed closest in CTV first; the screen shows the gap, who is
   the underdog, and how much petty cash the gap is worth.
2. Attribute SPP events (live-previewed by the engine; the score is derived from
   the touchdowns), pick an MVP, add a casualty (injured player + D16, plus D6
   for a lasting injury). **File report** stages it (`awaiting_confirm`) — no
   rosters change yet.
3. **Sign in as Coach B** → **Confirm & commit** (a coach can't confirm their own
   report). On commit the engine banks each player's SPP, applies injuries and
   winnings in one transaction, and the ladder updates.
4. **Develop a player** → open the team page and a player's SPP gauge to spend
   banked SPP. This — never the game report — is where SPP is spent and CTV rises.
5. **Register a veteran team** → `/teams/register`, declare a squad with skills
   and stat increases already on it, and watch the CTV total add up as you go.
6. **Sign in as Commissioner** (or Admin) → open a committed game → **Edit
   committed result**. The previously-applied result is reversed and the amended
   one applied atomically.

**Committed-result editing** stores the applied plan at commit time
(`match.commit_plan` event) and reverses it exactly before re-applying, appending
`match.reopened`/new report events rather than deleting history. Because a game
plan only carries SPP/injuries/winnings (advancements are bought separately in
team management), reversing/re-applying a game never touches a player's
advancements. Deferred edge: reversing a player's *death* assumes this game was
the cause.

### Discord sign-in setup

The app runs locally **without** Discord: `/login` shows a "Discord not
configured" screen, and with `DEV_AUTH="true"` in `.dev.vars` it offers a
dev-only sign-in shim. To enable real Discord OAuth:

1. Create an application at <https://discord.com/developers/applications>.
2. Under **OAuth2**, copy the **Client ID** and **Client Secret**.
3. Add a **Redirect** (OAuth2 → Redirects):
   `http://localhost:5173/api/auth/callback/discord` (and your production
   origin's equivalent when you deploy).
4. `cp .dev.vars.example .dev.vars` and fill in `DISCORD_CLIENT_ID`,
   `DISCORD_CLIENT_SECRET`, and a random `BETTER_AUTH_SECRET`
   (`openssl rand -base64 32`). `.dev.vars` is gitignored — never commit secrets.
   In production use `wrangler secret put <NAME>`.
5. After a user first signs in, make them admin: `npm run db:seed:local -- <email>`.

## Authorization

Enforced server-side in loaders/actions via `app/lib/authz/`: admin → anything;
commissioner → edit teams/matches within the league they commission; player →
only their own teams and their own *unsubmitted* matches. Predicates are pure
and unit-tested. Commissioner is a per-competition grant, not a global role —
which is why the eternal league remains a `competitions` row.

## Rules data corrections

The originally scraped `rules/05_league_play.json` was wrong about the whole
advancement system. It has been corrected against the live BB2025 rules
([bloodbowlbase.ru](https://bloodbowlbase.ru/bb2025/core_rules/league_play/),
[mordorbihan.fr](https://mordorbihan.fr/en/bloodbowl/2025/rules/spp)), and the
machine-readable tables now live in `app/data/bloodygit/advancement_tables.json`
(the engine cross-checks itself against them in `data-consistency.test.ts`).

| Rule | Was (wrong) | Now (BB2025) |
|------|-------------|--------------|
| Advancement | thresholds 6/16/31… + 2D6 roll | **spend SPP**, cost by rank & type |
| AV improve | target down (8+ to 7+) | **target up (8+ to 9+)** |
| MVP | D3+3 | **flat 4 SPP** |
| SPP events | "pass that leads to a TD" | **Completion 1, Throw-mate 1, Deflection 1, Int 2, Cas 2, TD 3, MVP 4** |
| Elite skills | not valued | **+10k** value (Block/Dodge/Guard/Mighty Blow) |
| Injuries | old-edition names, Badly Hurt = MNG | **2D6 injury roll, D16 casualty table, D6 lasting-injury** (coach-confirmed) |

The injury sequence is confirmed BB2025: Badly Hurt has no lasting effect;
Seriously Hurt = miss next game; Serious Injury adds a Niggling Injury; Lasting
Injury applies −1 to a characteristic. Reductions move the *opposite* way from
improvements (−1 MA/ST lowers the value; −1 AG/PA raises the target; −1 AV lowers
the target). All corrections were written back to the upstream `bloodygit` repo
so `npm run sync-data` stays consistent.
