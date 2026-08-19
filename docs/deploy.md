# Deploying to Cloudflare

Bloodcobbler runs as a single Cloudflare Worker: the React Router app, its
server loaders/actions, and the static client assets all deploy together, with
D1 as the database. There is no separate frontend host and no origin server.

Everything below targets the **`production`** environment defined in
`wrangler.jsonc`. Local development is untouched by it — `npm run dev` still
uses the top-level config and a SQLite file under `.wrangler/state`.

## One-time setup

### 1. Authenticate

```bash
npm run cf:login     # opens a browser; authorises Wrangler against your account
npm run cf:whoami    # confirm which account you are on
```

### 2. First deploy (creates the database)

```bash
npm run deploy
```

`env.production.d1_databases` deliberately omits `database_id`, so Wrangler
**provisions the `bloodcobbler-db` database on this first deploy** and binds it.
Nothing to copy and paste.

Wrangler prints the deployed URL, e.g. `https://bloodcobbler.<subdomain>.workers.dev`.

### 3. Hosts and leagues

One Worker serves every league from **one origin**; the **request's path** picks
which, via `competitions.slug`:

| URL | Serves |
|---|---|
| `bb-league.com/leagues` | the league directory |
| `bb-league.com/league/co` | the league whose `slug` column is `co` |
| `bb-league.com/league/co-sevens` | likewise |
| `co.bb-league.com/…` | 301 shorthand onto `bb-league.com/league/co/…` |

**Adding a community is a `competitions` row and nothing else** — no `routes`
entry, no `APP_ORIGINS` entry, no deploy. The two `wrangler.jsonc` routes cover
every league that will ever exist: the apex serves the app, and the
`*.bb-league.com/*` wildcard exists only so the subdomain shorthand can redirect.
That wildcard needs a **wildcard DNS record** in the zone (a proxied `CNAME` for
`*`), which you create once.

**A league's style (11s or Sevens) is a column its commissioner sets at
`/league/<slug>/settings` — never parsed from the slug**, because a community may
name its league anything. The slug is editable on that page too; renaming a
league breaks existing links to it.

### 4. Point the app at its real origin

`APP_BASE_URL` in `wrangler.jsonc` (under `env.production.vars`) is what
better-auth builds the Discord OAuth redirect from. Until it matches the URL
above, sign-in sends coaches to the wrong host.

Edit it to the URL Wrangler printed (or your custom domain), then redeploy:

```bash
npm run deploy
```

### 5. Create the migrations table and apply the schema

```bash
npm run db:migrate:remote     # applies drizzle/*.sql to the REMOTE D1
npm run db:migrations:list    # confirm nothing is pending
```

Run this again after every `npm run db:generate` — a deploy does **not** migrate
the database.

### 6. Set the secrets

Secrets are never in `wrangler.jsonc`. Each command prompts for the value:

```bash
wrangler secret put BETTER_AUTH_SECRET  --env production   # openssl rand -base64 32
wrangler secret put DISCORD_CLIENT_ID   --env production
wrangler secret put DISCORD_CLIENT_SECRET --env production
npm run cf:secrets                                          # list what is set
```

`BETTER_AUTH_SECRET` is **required in production**. Without it the app refuses
to serve rather than falling back to the dev signing secret, which is a constant
committed to this repo and would let anyone forge a session
(`app/lib/auth/auth.server.ts`, `sessionSecret`).

> **Never set `DEV_AUTH` in production.** It enables the no-password persona
> login shim (`/dev-login`) that hands out admin accounts. It is off unless the
> var is literally `"true"`, and the production config never sets it.

### 7. Point Discord at the deployed origin

In the [Discord developer portal](https://discord.com/developers/applications) →
your app → **OAuth2 → Redirects**, add:

```
https://bb-league.com/api/auth/callback/discord
http://localhost:5173/api/auth/callback/discord
```

**Exactly one production redirect URI, for ever.** Every league lives on the
apex, so the whole handshake begins and ends there however many leagues exist —
adding a community needs no trip to the Discord portal.

This is why the tenancy is path-based: there is one origin, so one session
cookie, one trusted origin and one redirect URI. A coach signs in once and is
signed in for every league. `COOKIE_DOMAIN` is deliberately unset, which keeps
the session cookie host-only on the apex — no subdomain can read it.

Keep the localhost entry so local development still works.

### 8. Make yourself admin

The first coach to sign in is created as a `player`. Promote them:

```bash
wrangler d1 execute bloodcobbler-db --remote --env production \
  --command "UPDATE users SET role = 'admin' WHERE email = 'you@example.com'"
```

### 9. Create the leagues

Leagues are created **in the app**, not by SQL — which is why this comes last:
sign-in has to work first. Go to `/league/new` (the "Start a league" button on
`/leagues`). Whoever creates one becomes its commissioner, and can rename it,
move it or set its game at `/league/<slug>/settings` afterwards. Set the style
before anyone drafts into the league — it cannot be changed once it has teams.

Every coach may create **two** leagues. An admin raises that per-coach at
`/admin/users`; admins themselves are uncapped. Nothing else has to exist first
— a league is a row, so there is no `routes` entry and no deploy involved.

## Routine deploys

```bash
npm run deploy          # build (CLOUDFLARE_ENV=production) + wrangler deploy
npm run deploy:dry      # validate the build and bindings, upload nothing
npm run cf:tail         # stream live logs from production
```

Because the Cloudflare Vite plugin bakes the target environment into the build,
the build and the deploy must agree on it — which is why `deploy` always runs
both halves rather than letting you `wrangler deploy` a stale local build.

## Rollback

```bash
npx wrangler versions list --env production
npx wrangler rollback --env production            # previous version
npx wrangler rollback <VERSION_ID> --env production
```

A rollback moves **code only**. It does not undo a migration, so a deploy that
shipped a destructive migration needs the database restored too — take an export
first when a migration drops or rewrites anything:

```bash
npx wrangler d1 export bloodcobbler-db --remote --env production --output backup.sql
```

## What is deployed where

| Thing | Where it lives | How it gets there |
|---|---|---|
| App + loaders/actions | The Worker | `npm run deploy` |
| Client JS/CSS | Worker static assets (`build/client`) | same deploy |
| Schema | D1 `bloodcobbler-db` | `npm run db:migrate:remote` |
| Secrets | Worker secrets | `wrangler secret put … --env production` |
| `APP_BASE_URL` / `APP_ORIGINS` | `wrangler.jsonc` (committed) | `npm run deploy` |
| A league's address | `competitions.slug` | SQL, or `/league/<slug>/settings` |
| Reference data (rosters, skills) | Bundled into the Worker | same deploy |

## Notes

- **The demo seed is local-only.** `npm run db:seed:demo` writes to the local
  D1; production starts empty, which is what you want for a real community.
- **Cost.** A community-sized league fits comfortably inside the Workers and D1
  free tiers; D1 bills on rows read/written, and every league-wide page does a
  handful of full scans (`loadLeagueSnapshot`), so watch that if the league
  grows to thousands of teams.
- **`compatibility_date`** is pinned in `wrangler.jsonc`. Bump it deliberately
  and redeploy; it changes runtime behaviour.
