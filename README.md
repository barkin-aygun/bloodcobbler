# Bloodcobbler

A Blood Bowl (BB2025) league & tournament manager for our tabletop community.
Build rosters, run game night, spend SPP to advance players, and organise
leagues and tournaments — sign in with Discord.

See the one-page charter for the full vision, features, and roadmap.

## Status

**Phase 1 — the league loop (in progress).** The end-to-end develop-a-team-
through-a-game loop works: a commissioner runs a league and generates fixtures;
a coach files a guided post-game report; the opponent confirms; the engine
develops both rosters on commit.

- ✅ Vendored BB2025 reference data (31 teams, 109 skills, 63 star players)
- ✅ Pure-TypeScript rules engine: SPP, spend-SPP advancement, characteristic
  caps, injuries, roster legality, Team Value
- ✅ React Router v7 on Cloudflare Workers, D1 + Drizzle, better-auth (Discord),
  three-tier server-side authorization, dashboard, competitions & team pages
- ✅ Competition management (create league/tournament/exhibition, add teams,
  round-robin fixtures) + the confirm-to-commit post-game wizard (SPP, MVP,
  injuries, winnings) → standings update on commit; spend-SPP advancement lives
  in team management (Develop players), not the game report
- ⬜ Inducements/petty cash, hire/fire-between-games UI, Swiss/brackets (deferred)
- ⬜ Durable Object live match session (Phase 2)

## Stack

Full TypeScript on Cloudflare (advised by a Fable architecture consult):

| Layer      | Choice |
|------------|--------|
| App        | React Router v7 (framework mode) + Tailwind, on Cloudflare Workers |
| Database   | Cloudflare D1 (SQLite) + Drizzle ORM |
| Live sync  | One Durable Object per match (WebSockets + Hibernation) |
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
    bloodygit/        # vendored reference data (do not hand-edit; see below)
    schema.ts         # Zod schemas + typed loaders (TEAMS, SKILLS, STAR_PLAYERS)
  lib/rules/          # the BB2025 rules engine (pure TS)
    spp.ts            # SPP awards + advancement thresholds
    advancement.ts    # the 2D6 advancement table + characteristic caps
    injury.ts         # lasting-injury effects
    roster.ts         # draft legality + Team Value
    types.ts
scripts/
  sync-data.ts        # re-vendor data from ../bloodygit and re-validate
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
npm test                    # rules-engine, data, authz, standings, CTV golden tests
npm run typecheck           # route typegen + both tsconfig projects

# Database (Cloudflare D1 + Drizzle), local only — no Cloudflare account needed
npm run db:generate         # regenerate SQL migrations from app/lib/db/schema.ts
npm run db:migrate:local    # apply migrations to the local D1 (.wrangler/state)
npm run db:seed:demo        # insert sample leagues/tournaments/teams (dev, idempotent)
npm run db:seed:local       # promote a user to admin (see scripts/seed-local.ts)
```

To play the demo locally:

```bash
npm run db:migrate:local
npm run db:seed:demo        # 20 coaches, 40 teams, a league + two tournaments
npm run dev                 # then open /login (DEV_AUTH=true) and pick a persona
```

### Demo layout (from `npm run db:seed:demo`)

Deterministic and idempotent. Structure:

- **20 coaches**, each with **2 teams** (one `league`/drafted + one
  `tournament`/matched-play), across various races → **40 teams**. Grishnak
  (Coach A) and Helga (Coach B) are two of the 20 so those personas have data.
- **Sunday Night Smashers** — a league in a **current season (Season 1)** with
  **two divisions of 8** (16 coaches' league teams). Grishnak vs Helga has one
  committed game + one **scheduled** fixture (the file→confirm loop).
- **Autumn Blood Cup** — Tournament A, **8** teams: the 4 coaches not in the
  league + 4 league coaches (all their *tournament* teams).
- **Midwinter Mayhem** — Tournament B, **6** coaches' tournament teams.
- Cyrus commissions all three. Tournaments only ever contain `tournament`-mode
  teams (BB2025: a drafted league team can't enter a tournament — see
  `docs/features/team-mode.md`).

### Four demo personas (DEV_AUTH login picker)

`/login` shows four fixed accounts you can switch between to demo the whole loop:

| Persona | Role | Can do |
|---------|------|--------|
| **Ada (Admin)** | global admin | anything, anywhere |
| **Cyrus (Commissioner)** | commissions the demo league + both tournaments | edit/override any game in them; add teams; make fixtures |
| **Grishnak (Coach A)** | owns *Da Green Machine* (league) + a tournament team | file reports for own games |
| **Helga (Coach B)** | owns *Reikland Reavers* (league) + a tournament team | confirm filed results |

Once signed in, the **user name at the top-right of the header becomes a persona
switcher** (dev builds only): a dropdown listing the four personas — with the
active one check-marked — plus **Log out**. Selecting one posts to `/dev-login`
(reusing `DEV_USERS`/`DEV_PERSONAS` from `app/lib/auth/dev-users.ts`) and reloads
the current page as that user, for fast switching. This is gated entirely on
`DEV_AUTH`: when it is off (production), the header is just the plain user name +
Sign out — the switcher never renders.

### Try the league loop (the Phase 1 core)

The seed puts a **scheduled fixture** (Da Green Machine vs Reikland Reavers) in
the "Sunday Night Smashers" league, plus one already-committed game.

1. **Sign in as Coach A** → open the league → the scheduled fixture → **File
   post-game report**. Attribute SPP events (live-previewed by the engine; the
   score is derived from the touchdowns), pick an MVP, add a casualty (injured
   player + D16, plus D6 for a lasting injury). **File report** stages it
   (`awaiting_confirm`) — no rosters change yet. (A game only *earns* SPP;
   players *spend* it later in team management — see below.)
2. **Sign in as Coach B** → **Confirm & commit** (a coach can't confirm their
   own report). On commit the engine banks the SPP each player earned (CTV
   unchanged — no skill is bought here), applies the injury (MNG / −1
   characteristic), and winnings — in one transaction — and standings update.
3. **Develop a player** → as the team's owner (or its event's commissioner),
   open **Manage team** → **Develop players (spend SPP)** and buy an advancement
   with a player's banked SPP. This — never the game report — is where SPP is
   spent and CTV rises. Requires the `rosterManagement` flag.
4. **Sign in as Commissioner** (or Admin) → open a committed fixture →
   **Edit committed result**. The wizard is pre-filled; change the score/outcome
   and save. The previously-applied result is **reversed** and the amended one
   applied atomically, so rosters, treasuries, and standings all reflect the
   correction. (Pre-commit, a commissioner can also **override** — file & commit
   directly without the opponent confirming.)

**Committed-result editing** stores the applied plan at commit time
(`match.commit_plan` event) and reverses it exactly before re-applying, appending
`match.reopened`/new report events rather than deleting history. Because a game
plan only carries SPP/injuries/winnings (advancements are bought separately in
team management), reversing/re-applying a game never touches a player's
advancements. Deferred edge: reversing a player's *death* assumes this game was
the cause. Inducements, the full winnings formula, and brackets remain deferred.

## Web app (Phase 0 shell)

React Router v7 (framework mode) on Cloudflare Workers, Cloudflare D1 + Drizzle,
better-auth (Discord OAuth), Tailwind CSS.

- **Pages**: the home page (`/`) is the leagues/tournaments hub — signed-out
  visitors see only the public **All Leagues & Tournaments** list plus a sign-in
  prompt; signed-in coaches also get **My Teams** (with CTV) and **My
  Tournaments** (with standing). Public, view-only detail pages at
  `/competitions/:id` and `/teams/:id`; the team builder (`/teams/new`) requires
  sign-in.
- **Layout**: `app/routes/` (pages), `app/components/` (shared UI),
  `app/root.tsx` (shell), `workers/app.ts` (Worker entry), `app/lib/db/` (Drizzle
  schema + client), `app/lib/auth/` (better-auth + session), `app/lib/authz/`
  (pure authorization + route guards), `app/lib/rosters.ts` / `app/lib/teams.ts`
  / `app/lib/standings.ts` (reference-data + CTV + standings, all pure/tested).
- **Two TS projects**: `tsconfig.json` (pure engine/authz/standings/scripts, Node
  libs) and `tsconfig.cloudflare.json` (routes/workers/DB/auth, DOM + Workers libs).
- **Authorization** (`authorization-model.md`) is enforced server-side in
  loaders/actions via `app/lib/authz/`: admin → anything; commissioner →
  edit teams/matches within their competition; player → only their own teams and
  their own *unsubmitted* matches. Predicates are pure and unit-tested.
- **CTV** = `teamValue(players, equipment)` from the rules engine (player base
  cost + advancement value + re-rolls at the team's per-reroll cost + coaches +
  cheerleaders + apothecary). **Standings** count only committed matches
  (win 3 / draw 1), ranked by points then touchdown difference.

### Discord sign-in setup

The app runs locally **without** Discord: `/login` shows a "Discord not
configured" screen, and with `DEV_AUTH="true"` in `.dev.vars` it offers a
dev-only "Sign in as admin/player" shim so the app and the authorization model
are reachable. To enable real Discord OAuth:

1. Create an application at <https://discord.com/developers/applications>.
2. Under **OAuth2**, copy the **Client ID** and **Client Secret**.
3. Add a **Redirect** (OAuth2 → Redirects):
   `http://localhost:5173/api/auth/callback/discord` (and your production origin's
   equivalent when you deploy).
4. `cp .dev.vars.example .dev.vars` and fill in `DISCORD_CLIENT_ID`,
   `DISCORD_CLIENT_SECRET`, and a random `BETTER_AUTH_SECRET`
   (`openssl rand -base64 32`). `.dev.vars` is gitignored — never commit secrets.
   In production use `wrangler secret put <NAME>`.
5. After a user first signs in, make them admin: `npm run db:seed:local -- <email>`.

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
