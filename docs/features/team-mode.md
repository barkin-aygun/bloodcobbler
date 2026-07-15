# Team mode (league vs tournament)

**Flag:** none — a core roster rule (always on).

## What it does
Every team has a **mode**: `league` (a drafted, developing team) or `tournament`
(a matched-play team). BB2025 rule: a **drafted league team can't be entered in a
tournament** (and a matched-play tournament team isn't a developing league team).
This gates which competitions a team may join.

## Data model
`teams.mode` (`"league"` | `"tournament"`, default `"league"`). The team builder
(`/teams/new`) has a Play-mode select; teams default to `league`.

## The guard (rule)
Pure, unit-tested `canEnterCompetition(teamMode, competitionType)` in
`app/lib/teams.ts`:
- `league` team → **league** competitions only.
- `tournament` team → **tournament** competitions only.
- **exhibition** competitions accept either.

Enforced server-side in the competition page's `add-team` action (returns an error
otherwise), and the free-agent "add team" dropdown only offers eligible teams.

## Notes
- The seed (`npm run db:seed:demo`) gives each coach one `league` and one
  `tournament` team, and only ever puts tournament teams in tournaments.
