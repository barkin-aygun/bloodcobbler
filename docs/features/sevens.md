# Team styles: 11s and Blood Bowl Sevens

**Flag:** none — like the eternal league itself, a team's style is part of the
product rather than a feature. Every team has one; `elevens` is the default and
what every team created before this existed is.

## What it does

A coach picks the game when they create a team: eleven-a-side, or Blood Bowl
Sevens. The two share everything this app models — the same 31 rosters, skills,
injuries and Team Value maths — and differ in a short list of numbers plus how
players advance. They are **separate competitions inside one league**: a 7s team
can only ever play another 7s team, and each style is ranked on its own ladder.

A team's style is fixed at creation. There is no conversion, because the two are
drafted against different budgets and roster shapes — a converted team would be
one that could not legally have been drafted.

## ⚠ Status: draft numbers CONFIRMED, advancement still pending

The Sevens section of the Third Season text (**Spike issue 22**) has landed and
the **draft numbers below are confirmed and implemented** — flat 100,000 GP
re-rolls, Dedicated Fans 1–5, staff prices. What remains provisional or
deferred:

- The **Player Advancement value table** (+10k/+20k primary, +20k/+30k
  secondary, first-vs-later) and the Leader/Pro ban are confirmed but not yet
  wired in — that work is game-recording adjacent and was deliberately left
  for a separate pass.
- **The Draft and re-drafting are awareness-only**: the eternal league does
  not run them, so the app models no poaching at all (the old per-game poach
  roll no longer exists in the rules; it happens at the mid-season break, and
  we do not use it).

Where the official text and a widely-circulated community pack (Hull Angels
"Sevens 2025 Edition" — *not* a Games Workshop document, despite the cover)
disagree, we follow the official text and record the disagreement:

| Rule | Death Zone (followed) | Community pack |
|---|---|---|
| Sideline staff | 20k coach / 20k cheerleader / 80k apothecary | "hired as normal" (10k/10k/50k) |
| The Draft | player simply leaves | player leaves **and** pays the coach their skill value |

The Sevens staff prices are confirmed against Spike 22 (20k/20k/80k), so the
community pack's "hired as normal" reading is out. Full provenance and the
awareness-only sections live in `docs/features/sevens-ts3-notes.md`.

## Drafting a Sevens team

| Rule | 11s | 7s |
|---|---|---|
| Draft budget | 1,000,000 | **600,000** |
| Squad size | 11–16 | **7–11** (11 is an absolute ceiling, ever) |
| Non-Linemen | unlimited | **max 4** |
| Team re-rolls | 0–8, buyable later at double | **0–6, flat 100,000 GP each (any roster), never buyable later** |
| Dedicated Fans | 1, +1 per 20,000 GP, max 6 | **1, +1 per 20,000 GP, max 5, draft-only** |
| Players on the pitch | 11 | **7** |
| Progression | earn and spend SPP | **no SPP** — see below |

"Non-Lineman" is decided by the roster's `Lineman` keyword, falling back to the
position label when a team carries no keywords at all. That fallback exists for
exactly one team: **Slann**, whose vendored data has no keywords on any of its
four positions, so without it every Slann player would count against the cap and
the team would be undraftable at Sevens. That is an upstream data gap worth
pushing back to `bloodygit`.

## Progression: no SPP

Sevens players "do not earn Star Player Points for their achievements". The
league still records every touchdown, casualty and completion — the score is
derived from touchdown attributions, and the stats pages count them — but
nothing is banked, and there is no MVP, because there are no points to award.

Instead, in the post-game report:

1. **One player per team gains a randomly-rolled skill.** Two routes, differing
   in both who advances and which table is rolled: a player of the coach's
   choice takes a random **primary** skill, or a randomly selected player takes
   a random **secondary** one. The player must have played and must not have
   been killed in that game. The advancement costs 0 SPP but adds its normal
   value to CTV.
2. **"The Draft" — RETIRED in the rules, awareness-only.** The Third Season
   text abolished the per-game poach roll: players can no longer be lost in
   the middle of a season to a call-up, and offers/re-drafting happen only at
   the mid-season break — which an eternal league never runs. The app still
   carries the old post-game Draft step for now (game recording is untouched
   in this pass); it is scheduled for removal when that code is next worked
   on. See `docs/features/sevens-ts3-notes.md` for the recorded-but-unused
   retention rules (pay Current Value to keep a player, +15k if kept).

Because of this, `/teams/:id` hides the SPP gauges for a 7s team and
`rosterManagement`'s "develop a player" is unavailable there — the advancement
belongs to the game, not to roster management. This is the mirror image of
eleven-a-side, where a game *only* earns SPP and never buys advancements.

## Data model

| Column | Meaning |
|---|---|
| `teams.style` | `elevens` \| `sevens`. Fixed at creation, defaults to `elevens` (migration `0020_team_style`). |
| `players.departed` | Poached out of the roster by The Draft. Distinct from `dead`: alive, keeps their whole record, no longer on this team (migration `0021_player_departed`). |

Two new match events carry Sevens progression through the append-only log:
`player.sevens_advancement` and `player.sevens_draft`.

`PlayerUpdate.departed` is **optional** because commit plans are persisted —
every plan stored before Sevens existed genuinely lacks the field, and reads as
false when such a game is later reversed.

## Code

| File | Role |
|---|---|
| `app/lib/rules/sevens.ts` | **The one file to change when the new rules land.** Every Sevens number, each with its source. |
| `app/lib/rules/ruleset.ts` | The `Ruleset` record both styles are described by, `ELEVENS`, and `rulesetFor()`. |
| `app/lib/rules/roster.ts` | Legality/budget/Team Value, all parameterised by a `Ruleset`; `isLineman()`. |
| `app/lib/eternal.ts` | `laddersByStyle()`, and same-style-only opponent matching. |
| `app/lib/postgame/report.ts` | Zeroes SPP for Sevens; builds its free advancement; resolves The Draft. |

The engine defaults to `ELEVENS` everywhere a ruleset is optional, so every
pre-existing call site keeps its exact behaviour.

## Routes

| Route | Sevens behaviour |
|---|---|
| `/teams/new` | Game picker beside the roster picker; budget and limits follow it. |
| `/teams/register` | Same picker; no budget, but Sevens limits and prices apply. |
| `/games/new` | Only same-style opponents are offered, and the action rejects a cross-style POST. |
| `/league` | One ladder per style, each labelled once both are in play. |
| `/matches/:id/report` | Hides MVP; adds the advancement and Draft steps. |
| `/teams/:id` | Shows the style; hides SPP gauges and "develop". |
| `/teams/:id/manage` | Sevens caps, prices, and no buying re-rolls after the draft. |

## Deferred / notes

- **Sevens-specific inducements** (Extra Team Training, "no Star Players") are
  not modelled; inducements are behind their own flag and still eleven-a-side.
- **The random-player route is on the coach's honour.** The app records which
  player advanced, not the dice that selected them — the same trust model as the
  D16 casualty roll a coach types in.
- **The kick-off, injury and Prayers-to-Nuffle table changes** in Sevens affect
  play at the table, not what this app records, so they are out of scope.

[dz]: https://bloodbowlbase.ru/bb2020/death_zone/blood_bowl_sevens/
