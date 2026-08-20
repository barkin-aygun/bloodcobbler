# Feature tracker

Status: **todo** · **flagged off** (built, switched off by default) · **done**

## Wanted

| Feature | Status | Notes |
|---|---|---|
| **League creation** | done | `/league/new`: name, address, game. Anyone signed in may create one and commissions what they create; two each, raised per-coach by an admin at `/admin/users` (`users.league_limit`). |
| **Staff management** | todo | Creating a league now grants its commissioner, but nothing else does: appointing a second commissioner, or promoting a coach to admin, is still SQL. Wants a league staff page and a role control on `/admin/users`, which already exists for the league limit. |
| **Joining a league** | done | Ladder carries a team picker plus draft/register links that pre-choose the league and game; the team page carries the same control. One write path (`joinCheck`/`setTeamLeague`): a team that has played is pinned to its ladder, because moving it would rewrite its opponents' records. |
| **Graveyard** | todo | League-wide roll of the dead, tracked and honoured. Dead players are already kept and excluded from Team Value. Fired players are kept too but do **not** belong here — they are alive; see the team page's "Released" list. |
| **Audit log** | partial | Matches are fully audited (`match_events` carries `actor_id` for filing, confirming, disputing, the commit plan and a commissioner reopen; `advancement_rolls`/`sevens_ceremonies` record who rolled). Firings now record who and when (`players.fired_at`/`fired_by_id`). Everything else — hiring, staff and treasury purchases, SPP spending, league joins, and every admin surface (flags, CMS, roster CMS, `/admin/users`) — mutates in place with no actor and no before/after. Wants a general `audit_events` table shaped like `match_events`. |
| **D1 bound-parameter cap** | done | D1 refuses a query with more than 100 bound parameters, and a multi-row INSERT binds every column of every row. Registering an eleven-a-side squad (11 x ~17) failed outright, so no 11s team could be registered at all; the match-commit path had the same shape. All seven multi-row inserts now go through `insertGroups` (`app/lib/db/bulk.ts`), which reads the table's width and splits into `db.batch()` statements. Watch for it in any NEW multi-row insert. |
| **Sevens rules review** | waiting | Every Sevens number is provisional, sourced from BB2020 Death Zone. Third Season Death Zone expected 2026-08-22. Confined to `app/lib/rules/sevens.ts` — a one-file diff plus its tests. See `docs/features/sevens.md`. |
| **Live match session** | todo | Durable Object per match for live in-game tracking. Nothing built. |

## Built, switched off

Flip in `/admin/flags`, or `FLAG_<NAME>` in `.dev.vars`.

| Flag | What it adds |
|---|---|
| `inducements` | Pre-game inducements + petty cash |
| `starPlayers` | Hire Star Players as inducements |
| `winningsFormula` | Full winnings / Dedicated Fans formula (vs D6 × 10k) |
| `awards` | Awards pages derived from stats |
| `rosterCms` | Admin CMS for custom rosters and positionals |
| `announcementsCms` | Announcements and house-rules pages |

## Not doing

Deliberate, so nobody builds them by mistake.

| | Why |
|---|---|
| **Friendlies / games outside a league** | Every game belongs to a league. A team with no league simply cannot be challenged until it joins one — that is the rule, not a gap. |
| **Fixtures, scheduling, pairings** | Leagues are eternal only. Coaches arrange their own games and record them afterwards; every game is a friendly exhibition. A commissioner never schedules or pairs. |
| **Seasons, divisions, playoffs** | Removed in the eternal pivot. See `docs/features/eternal-league.md`. |

## Open questions

- Should a Sevens ceremony be rolled by each coach for their own team, rather than by whoever files the report?
- Do the rare SPP events (interception, deflection, throw team-mate) stay in the engine at all, or come out of the vendored rules data too?
