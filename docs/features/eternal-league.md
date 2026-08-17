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

There may be **many** such leagues — one per community — and the request's HOST
picks which (`competitions.hostname`). `one_league_per_hostname` is a partial
unique index: two leagues cannot claim the same host, but any number may have
none (local development, or a league reached only through the directory). A
league also carries a `style`, set by its commissioner and never parsed from the
hostname; every team in it inherits that. See the README's hosting section and
[`sevens.md`](sevens.md).

Added to `teams` (migration `0018_eternal_league`):

| Column | Meaning |
|---|---|
| `founded_ctv` | CTV on the day the team registered. A team can enter at any progression, so its starting value is not a constant and has to be recorded for "since founding" to mean anything. Null for pre-eternal rows. |
| `retired` | Off the ladder and unchallengeable, history intact. |

`teams.mode`, `teams.division_id` and `matches.season_id` / `matches.round`
survive as inert columns so pre-eternal rows keep their meaning. Nothing writes
them any more.

## Code

| File | Role |
|---|---|
| `app/lib/eternal.ts` | Pure: the ladder, `matchup()` / petty cash, opponent proximity, fielding checks. |
| `app/lib/eternal.server.ts` | The singleton resolver + `loadLeagueSnapshot()`, the one join of teams → players → owner that every league-wide view uses. |
| `app/lib/registration.ts` | Pure: validates a declared veteran squad and derives its career SPP and CTV. |

## Routes

| Route | Who | What |
|---|---|---|
| `/` | public | The hub: what is waiting on you, your teams, the top of the ladder, recent results. |
| `/league` | public | The full ladder: ranked, provisional and retired. |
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

- The ladder and challenge screens are scoped to the league the host resolves
  to, so a community only ever sees its own teams. A team whose
  `competition_id` is null appears in no league.
- Journeymen are advisory only: `fieldingCheck()` reports how many a team is
  short of 11, but never blocks a game, because Blood Bowl does not.
- Retirement is reversible from **Manage team**.
