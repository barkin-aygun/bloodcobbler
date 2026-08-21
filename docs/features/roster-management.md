# Roster management (hire/fire + staff)

**Flag:** `rosterManagement` (default off) — env `FLAG_ROSTER_MANAGEMENT`, or a `feature_flags` row.

## What it does
Between-games team management: hire players (respecting per-position `qty_max` and
the 16-player cap, paid from treasury), fire players (no refund), and buy re-rolls
(double base cost after creation, max 8), assistant coaches, cheerleaders, and an
apothecary (if the team may take one). Costs/limits are a pure, tested helper
(`app/lib/roster-management.ts`).

**Develop players (spend SPP).** This is the **only** place SPP is spent — the
post-game report wizard records SPP *events* (touchdowns, casualties, MVP, …) so
players *earn* banked SPP on commit, but it has no advancement step; buying skills
happens here, between games. Each player is listed with their **available SPP** =
banked `spp` − SPP already spent on existing advancements. A coach picks a type
(random/chosen primary/secondary, or +1 characteristic) and the skill/stat, and
spends the SPP. SPP is a career total that never decreases — buying an
advancement records it (raising CTV via `teamValue`/`computeCtv`) and costs **no
gold**; "available" SPP is always derived from what's been spent. The
affordability + record-building step is the pure, unit-tested helper
`buildAdvancement` in `app/lib/postgame/report.ts` (SPP cost at the next tier,
primary 20k / secondary 40k / Elite +10k skill value, characteristic value) — the
single place any advancement is priced, since games no longer buy skills.
Affordability **and** skill legality (the
picked skill must be an available option in the player's primary/secondary
categories, not already owned; characteristics must be MA/ST/AG/PA/AV) are
re-validated server-side; the client picker is never trusted. Because available
SPP is recomputed from the persisted advancements on every request, a coach can
never spend past their banked SPP (double-submit-safe via POST→redirect).

## Firing is recorded, not deleted
Firing sets `players.fired_at` and `players.fired_by_id` (migration
`0026_fired_players`); it does **not** delete the row. A fired player is off the
roster in every sense that matters — out of Team Value (`countsTowardValue`),
absent from the report wizard's fielding list and the Sevens ceremony, and their
shirt number is back in the pool for the next hire — but their record survives.

Deleting them was actively destructive: `player_appearances` cascades from
`players`, so a firing silently rewrote how many games the team had played, and
`match_events.player_id` has no `ON DELETE` clause at all, so firing anyone who
had ever scored or been hurt would have failed on a foreign-key error.

A fired player is **not** in the graveyard — that is for the dead. They appear
in a "Released" list on the team page with what they left with (games, SPP,
advancements) and the date. There is still no refund and no re-hiring: firing
ends a career, it just no longer erases one.

`CtvPlayer` requires `dead`, `departed` **and** `firedAt` rather than making
them optional, so a new CTV call site that forgets one fails to compile instead
of quietly valuing players who are not on the team.

## Data model
No new tables — mutates the existing `teams` (treasury, rerolls, staff) and
`players` rows, plus the two `fired_*` columns above.

## Authorization
`canEditTeamRoster(ctx, team, teamCompetitionIds)` (pure, unit-tested) = admin;
the team's owner (coach); or a **commissioner of any competition the team is
entered in**. A team's roster is singular/global, so a commissioner's edit applies
team-wide. Enforced server-side in the `/teams/:id/manage` loader + action (all
hire/fire/staff/treasury/re-roll mutations). Coaches stay limited to their own
teams; a commissioner of a *different* event cannot edit.

## Routes
- `/teams/:id/manage` — owner, admin, or the team's-event commissioner. Linked
  from the team page ("Manage roster") when the flag is on — the affordance now
  surfaces for commissioners of the team's competition, not only the owner.

## How to enable / disable
`FLAG_ROSTER_MANAGEMENT=on` in `.dev.vars`, or a `feature_flags` row.

## Positional keywords
Lineman, Big Guy, Blocker, Thrower and the rest are **keywords**, not names. The
roster data carries both: `name` is what the player is called ("Gutter Runner",
"Rat Ogre") and `keywords` is what the rules act on. Coaches only ever see the
name — the picker on `/teams/new`, `/teams/:id/manage` and `/teams/register`
shows nothing else — while the engine reads the keywords.

Keywords are authoritative, with the `position` label as a fallback, because
they disagree in 14 places: the Ogre Runt Punter is *labelled* Special but
keyworded Big Guy, and the Norse Valkyrie is labelled Runner but keyworded
Catcher/Thrower. Counting labels would get those wrong. The fallback exists for
the Slann roster, which carries no keywords upstream (see `sevens.md`), and for
custom CMS rosters, where an admin names a position and there is nothing else
to go on.

Two rules turn on them today: the Sevens cap on players who are not Linemen
(`isLineman`), and each roster's total **Big Guy limit** (`isBigGuy` +
`TeamDef.bigGuyLimit`). The latter had been dropped on the floor — `big_guy_limit`
was missing from the zod schema in `app/data/schema.ts`, so it never reached the
engine, and Chaos Renegade (3 allowed, 4 listed), Old World Alliance (1 of 2)
and Underworld Denizens (1 of 2) could all field more Big Guys than BB2025
allows, since every position was individually inside its own `qty_max`. Enforced
now at the draft, at registration and on every hire, and guarded by a
data-consistency test so it cannot be silently dropped again.

## Deferred / notes
- Journeymen, Mighty Blow/skills on hire, star-player-slot limits, and selling
  players are out of scope. Re-roll/staff/player limits follow BB2025 basics.
- SPP development does not enforce characteristic-improvement caps;
  `improveCharacteristic` caps remain a follow-up if the app starts tracking each
  player's current stat line rather than a list of advancement records.
