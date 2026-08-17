/**
 * Server-side access to THE eternal league.
 *
 * The app is a single perpetual league, but it is still stored as a row in
 * `competitions`. That is deliberate rather than vestigial: `matches`
 * .competition_id is NOT NULL, and the whole authorization model grants
 * commissioner powers per-competition (see app/lib/authz). Keeping one
 * competition row means league staff are simply commissioners of it, and every
 * existing guard, commit and cascade path keeps working unchanged.
 *
 * A partial unique index (`one_eternal_league`) makes the singleton a database
 * invariant, so the lazy bootstrap below cannot race two leagues into being.
 */
import { eq } from "drizzle-orm";

import type { Db } from "~/lib/db/index.ts";
import { computeCtv } from "~/lib/teams.ts";
import {
  competitions,
  matches,
  players,
  teams,
  users,
  type Competition,
} from "~/lib/db/schema.ts";
import type { LadderMatchRef, LadderTeamRef } from "~/lib/eternal.ts";
import type { TeamStyle } from "~/lib/rules/index.ts";

export const ETERNAL_LEAGUE_NAME = "The Eternal League";

/** The league row, or null before anyone has caused it to be created. */
export async function findEternalLeague(db: Db): Promise<Competition | null> {
  const row = await db.query.competitions.findFirst({
    where: eq(competitions.type, "eternal"),
  });
  return row ?? null;
}

/**
 * The league row, creating it on first use.
 *
 * `creatorId` only fills the `owner_id` audit column — ownership grants no
 * authority (that lives in `competition_commissioners`), so it is safe for
 * whichever coach happens to register the first team to bring the league into
 * existence. If a concurrent request wins the race, the unique index rejects
 * our insert and we re-read theirs.
 */
export async function getEternalLeague(
  db: Db,
  creatorId: string,
): Promise<Competition> {
  const existing = await findEternalLeague(db);
  if (existing) return existing;

  try {
    const inserted = await db
      .insert(competitions)
      .values({
        type: "eternal",
        name: ETERNAL_LEAGUE_NAME,
        format: "eternal",
        ownerId: creatorId,
        status: "active",
      })
      .returning();
    if (inserted[0]) return inserted[0];
  } catch {
    // Unique-index violation: someone else created it between our read and write.
  }

  const raced = await findEternalLeague(db);
  if (!raced) throw new Error("Could not create the eternal league.");
  return raced;
}

// ---------------------------------------------------------------------------
// League-wide reads
// ---------------------------------------------------------------------------

/** A team as every league-wide view needs it: identity, coach, power, status. */
export interface LeagueTeam extends LadderTeamRef {
  id: string;
  displayName: string;
  teamDefName: string;
  ownerId: string;
  ownerHandle: string;
  /** Eleven-a-side or Sevens — decides who it can be matched against. */
  style: TeamStyle;
  ctv: number;
  foundedCtv: number | null;
  retired: boolean;
  treasury: number;
  /** Players fit to take the pitch (not dead, not missing the next game). */
  availablePlayers: number;
}

/** A match with just enough context to route a coach to their next action. */
export type LeagueMatch = LadderMatchRef & {
  id: string;
  updatedAt: Date;
  /** Who filed the result — a coach may not confirm their own report. */
  filedById: string | null;
};

export interface LeagueSnapshot {
  league: Competition | null;
  teams: LeagueTeam[];
  matches: LeagueMatch[];
}

/**
 * Load every team (with CTV) and every match in one pass.
 *
 * The ladder, the hub and the challenge screen all need the same join of teams
 * → players → owner, and CTV is a pure function of a team's players plus its
 * staff, so it is computed here rather than stored. Community-scale data (tens
 * of teams, hundreds of players) makes three full scans cheaper than per-team
 * queries.
 */
export async function loadLeagueSnapshot(db: Db): Promise<LeagueSnapshot> {
  const [league, allTeams, allPlayers, allMatches, allUsers] = await Promise.all([
    findEternalLeague(db),
    db.select().from(teams),
    db
      .select({
        teamId: players.teamId,
        baseCost: players.baseCost,
        advancements: players.advancements,
        dead: players.dead,
        departed: players.departed,
        missingGames: players.missingGames,
      })
      .from(players),
    db
      .select({
        id: matches.id,
        homeTeamId: matches.homeTeamId,
        awayTeamId: matches.awayTeamId,
        homeScore: matches.homeScore,
        awayScore: matches.awayScore,
        state: matches.state,
        updatedAt: matches.updatedAt,
        filedById: matches.filedById,
      })
      .from(matches),
    db.select({ id: users.id, handle: users.handle }).from(users),
  ]);

  const handleOf = new Map(allUsers.map((u) => [u.id, u.handle]));
  const byTeam = new Map<string, typeof allPlayers>();
  for (const p of allPlayers) {
    const list = byTeam.get(p.teamId);
    if (list) list.push(p);
    else byTeam.set(p.teamId, [p]);
  }

  const shaped: LeagueTeam[] = allTeams.map((t) => {
    const roster = byTeam.get(t.id) ?? [];
    // A player poached by Sevens' "The Draft" is no longer on the roster, so
    // they neither add to its value nor can be fielded by it.
    const onRoster = roster.filter((p) => !p.departed);
    return {
      id: t.id,
      displayName: t.displayName,
      teamDefName: t.teamDefName,
      ownerId: t.ownerId,
      ownerHandle: handleOf.get(t.ownerId) ?? "Unknown coach",
      style: t.style,
      ctv: computeCtv(
        {
          teamDefName: t.teamDefName,
          rerolls: t.rerolls,
          assistantCoaches: t.assistantCoaches,
          cheerleaders: t.cheerleaders,
          apothecary: t.apothecary,
          style: t.style,
        },
        onRoster.map((p) => ({
          baseCost: p.baseCost,
          advancements: p.advancements,
        })),
      ),
      foundedCtv: t.foundedCtv,
      retired: t.retired,
      treasury: t.treasury,
      availablePlayers: onRoster.filter((p) => !p.dead && p.missingGames <= 0)
        .length,
    };
  });

  return { league, teams: shaped, matches: allMatches };
}
