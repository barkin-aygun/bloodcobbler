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

One Worker serves every league; the **request's host** picks which. The routes
in `wrangler.jsonc` map them:

| Host | Serves |
|---|---|
| `bb-league.com` | the league directory (claims no league of its own) |
| `co.bb-league.com` | the league whose `hostname` column is that value |
| `co-sevens.bb-league.com` | likewise |

Adding a community means adding a `routes` entry, an `APP_ORIGINS` entry, and a
`competitions` row whose `hostname` matches. **A league's style (11s or Sevens)
is a column its commissioner sets at `/league/settings` — never parsed from the
subdomain name**, because a community may name its addresses anything.

### 3b. Create the leagues

A league is created either by the first coach to draft a team on an unclaimed
host, or explicitly. Explicit is better, because a league auto-created by a
draft defaults to eleven-a-side and its style can no longer be changed once it
has teams:

```bash
# after you have signed in once, so a users row exists to own them
wrangler d1 execute bloodcobbler-db --remote --env production --command "
  INSERT INTO competitions (id, type, format, name, hostname, style, owner_id, status)
  VALUES (lower(hex(randomblob(16))), 'eternal', 'eternal',
          'CO Eternal League', 'co.bb-league.com', 'elevens',
          (SELECT id FROM users WHERE email = 'you@example.com'), 'active')"
```

Repeat with `'co-sevens.bb-league.com'` and `'sevens'`. Then grant yourself
commissioner on each:

```bash
wrangler d1 execute bloodcobbler-db --remote --env production --command "
  INSERT INTO competition_commissioners (competition_id, user_id)
  SELECT c.id, u.id FROM competitions c, users u
  WHERE c.hostname = 'co.bb-league.com' AND u.email = 'you@example.com'"
```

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

**Exactly one production redirect URI, for ever.** `AUTH_ORIGIN` pins the OAuth
handshake to the apex, so Discord only ever calls back there however many league
subdomains exist — adding a community needs no trip to the Discord portal. The
handshake may still *start* on a league subdomain: `COOKIE_DOMAIN=.bb-league.com`
scopes the session and OAuth state cookies to the parent domain, so they are
readable when the callback lands on the apex, and `/login` sends the coach back
to their own league afterwards via an absolute `callbackURL`.

That shared cookie is also the single sign-on: authenticate once and you are
signed in on every league. Every host under `.bb-league.com` is this same
Worker, so the cookie is only ever shared with ourselves — **never point a
subdomain of it at third-party content.**

Keep the localhost entry so local development still works; locally neither
`AUTH_ORIGIN` nor `COOKIE_DOMAIN` is set, so the flow stays on one origin.

### 8. Make yourself admin

The first coach to sign in is created as a `player`. Promote them:

```bash
wrangler d1 execute bloodcobbler-db --remote --env production \
  --command "UPDATE users SET role = 'admin' WHERE email = 'you@example.com'"
```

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
| Which league a host serves | `competitions.hostname` | SQL / the first draft on that host |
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
