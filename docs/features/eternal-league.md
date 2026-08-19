# The Eternal League

**Flag:** none — this is the product, not a feature. It cannot be turned off.

## What it does

Bloodcobbler tracks one Blood Bowl 2025 league that never ends. There are no
seasons, rounds, fixtures, divisions or playoffs. A coach keeps as many teams as
they like; any team may challenge any other at any time; and a team may join at
whatever progression its coach already plays at. Current Team Value is the axis
teams are compared on, and the underdog is paid the difference in petty cash.

Three design consequences follow, and they are why this is not just "a league
with the schedule switched off":

1. **Teams play unequal numbers of games**, so a cumulative points table would
   rank teams by how often they turn up. The ladder ranks by *points per game*
   and holds a team *provisional* (listed, unranked) until it has played
   `MIN_RANKED_GAMES`.
2. **Teams are unequal by design**, so strength is not segregated into
   divisions. Every pairing is legal, and `matchup()` converts the CTV gap into
   the underdog's petty cash plus a plain-language read on how lopsided it is.
3. **Nothing ever resets**, so a team leaves by *retiring*: it keeps every game,
   player and record it ever had, but drops off the ladder and out of challenges.

## Data model

A league is a row in `competitions` with `type = 'eternal'`. That is deliberate
rather than vestigial: `matches.competition_id` is `NOT NULL`, and the whole
authorization model grants commissioner powers per-competition, so keeping a
competition row means league staff are simply its commissioners and every
existing guard, commit and cascade path works unchanged.

There may be **many** such leagues — one per community — and the request's PATH
picks which: `competitions.slug` is the segment in `/league/<slug>`, so
`one_league_per_slug` is unconditional (a league without an address is
unreachable). `<slug>.bb-league.com` survives as a 301 shorthand onto that path.
A league also carries a `style`, set by its commissioner and never parsed from
the slug; every team in it inherits that. See [`sevens.md`](sevens.md).

Added to `teams` (migration `0018_eternal_league`):

| Column | Meaning |
|---|---|
| `founded_ctv` | CTV on the day the team registered. A team can enter at any progression, so its starting value is not a constant and has to be recorded for "since founding" to mean anything. Null for pre-eternal rows. |
| `retired` | Off the ladder and unchallengeable, history intact. |

`teams.mode`, `teams.division_id` and `matches.season_id` / `matches.round`
survive as inert columns so pre-eternal rows keep their meaning. Nothing writes
them any more.

Added to `users` (migration `0025_league_limit`): `league_limit`, how many
leagues that coach may create — see below.

## Who starts a league, and how many

Anyone signed in may create one at `/league/new`, and **commissions whatever
they create** — `createLeague()` writes the `competitions` row and the
`competition_commissioners` grant in one `batch`, because a league nobody can
administer is not a league. `competitions.owner_id` records who made it and
grants nothing on its own.

Creation is capped per user rather than gated on a role: **two leagues each**
(`users.league_limit`, default `DEFAULT_LEAGUE_LIMIT`), which covers a community
running an eleven-a-side ladder and a Sevens one alongside it. An admin raises
it for anyone at `/admin/users`; admins are themselves uncapped, since they can
already edit every league on the site. Being made commissioner of somebody
else's league costs a coach nothing — the count is of leagues *created*.

The address rules live in `app/lib/league-url.ts` and are shared with the
settings page: a slug is exactly what a DNS label may hold (so the subdomain
shorthand keeps working), `RESERVED_SLUGS` keeps `/league/new` for the route
that needs it, and a typed address is never silently rewritten — leaving the
field blank is what asks for one derived from the name.

## Getting a team onto a ladder

Three ways in, and a coach should not have to know which one they need. The
ladder carries all three: a picker that joins with a team they already have,
"+ Draft a team" and "+ Register a developed team". Both links carry the
league, so the GAME (11s or Sevens) and the league arrive pre-chosen on the
other page — and the team is a member the moment it exists. The team page
carries the same control for a squad drafted from somewhere else, which is what
a coach who lands there after drafting actually needs, since a team in no league
cannot be challenged by anyone.

Nothing offers a choice it would then refuse. A ladder only lists the coach's
teams that play ITS game; teams of the other game are absent rather than
rejected, because "7s and 11s are separate ladders" is not something a coach
should have to learn from an error message.

`joinCheck()` in `app/lib/leagues.ts` is the whole rule, and both write paths
(`/teams/:id/league` for the team and manage pages, the ladder's own action for
the picker) go through `setTeamLeague()` to apply it:

- **A team that has played is pinned to its ladder.** `computeLadder()` skips a
  match whose teams it does not hold, so moving a team that has played would
  take its games out of that ladder — and with them, its OPPONENTS' wins and
  losses. Records would rewrite themselves across other people's teams. Such a
  team leaves the way the eternal league says: by retiring. This binds staff
  too; a commissioner gets the same refusal.
- **A team plays its own game**, since its roster would not even be legal in the
  other one.

Anything else is allowed without ceremony: a team with no games joins, switches
or unaffiliates as often as its coach likes, because nothing depends on it yet.

## Code

| File | Role |
|---|---|
| `app/lib/eternal.ts` | Pure: the ladder, `matchup()` / petty cash, opponent proximity, fielding checks. |
| `app/lib/eternal.server.ts` | League lookup by slug, `createLeague()` + the allowance/address checks around it, and `loadLeagueSnapshot()` — the one join of teams → players → owner that every league-wide view uses. |
| `app/lib/registration.ts` | Pure: validates a declared veteran squad and derives its career SPP and CTV. |
| `app/lib/leagues.ts` | Pure: `leagueAllowance()` (may this user start another league) and `joinCheck()` (may this team join that one). |

## Routes

| Route | Who | What |
|---|---|---|
| `/` | public | The hub: what is waiting on you, your teams, the top of the ladder, recent results. |
| `/league/:slug` | public | That league's full ladder: ranked, provisional and retired. |
| `/leagues` | public | Every league on the site, and the button that starts one. |
| `/league/new` | signed in | Start a league, up to your personal limit; you commission it. |
| `/teams/:id/league` | team's coach | Action only: join or leave a league, then back to wherever the button was. |
| `/admin/users` | admin | How many leagues each coach may create. |
| `/games/new` | signed in | Challenge any active team; leads with the CTV gap and petty cash. |
| `/teams/new` | signed in | Draft a rookie side against the 1M budget. |
| `/teams/register` | signed in | Register an already-developed squad — no budget, CTV is whatever it works out to. |

## Registering at any progression

`/teams/register` has no gold budget, because the advancements a veteran squad
carries were *earned* rather than bought. What it does enforce is internal
consistency, so a registered team obeys the same invariants as one grown in-app:

- roster legality (squad size, per-position maxima, re-roll cap, apothecary);
- every declared skill must be one that position could actually have taken, and
  no player may take the same skill twice;
- **career SPP is derived**, never entered — it is the sum of what the declared
  advancements cost, plus any unspent SPP. That keeps the engine's invariant
  (career SPP ≥ SPP spent) true by construction.

## Flags this turns on

An eternal league needs progression, so several previously-dark features now
default **on**: `rosterManagement` (spending SPP between games *is* the league),
`editCascade` (a league with no end accumulates old results worth correcting),
`statEvents`, `statsViews` and `coachPages` (coaches run several teams at once).

## Deferred / notes

- The ladder and challenge screens are scoped to the league in the path, so a
  community only ever sees its own teams. A team whose
  `competition_id` is null appears in no league.
- Journeymen are advisory only: `fieldingCheck()` reports how many a team is
  short of 11, but never blocks a game, because Blood Bowl does not.
- Retirement is reversible from **Manage team**.
