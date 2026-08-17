/**
 * Server-side access to the eternal leagues.
 *
 * One Worker serves many leagues — one per community — and the request's HOST
 * is what picks which. `co.bb-league.com` and `co-sevens.bb-league.com` are two
 * separate leagues that happen to belong to the same community; a third
 * community gets its own subdomain and its own row.
 *
 * A league remains a row in `competitions`. That is deliberate rather than
 * vestigial: `matches.competition_id` is NOT NULL, and the whole authorization
 * model grants commissioner powers per-competition (see app/lib/authz), so
 * league staff are simply commissioners of their league and every existing
 * guard, commit and cascade path keeps working unchanged.
 *
 * A league's STYLE (11s or Sevens) is a column its commissioner sets — never
 * parsed out of the hostname. A community may name its subdomains anything, so
 * the name is an address, not a fact about the rules.
 */
import { and, eq, inArray, isNotNull } from "drizzle-orm";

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

/** Every eternal league, oldest first — the directory on the apex domain. */
export async function listLeagues(db: Db): Promise<Competition[]> {
  return db
    .select()
    .from(competitions)
    .where(eq(competitions.type, "eternal"))
    .orderBy(competitions.createdAt);
}

/**
 * The leagues a team of this style may join.
 *
 * A team is built for one game and can only ever be entered into a league that
 * plays it: a Sevens side has no business on an eleven-a-side ladder, and its
 * roster would be illegal there anyway. A team may also belong to NO league —
 * that is a normal state, not a missing value — so this list is always offered
 * alongside "unaffiliated" rather than forcing a choice.
 */
export async function leaguesForStyle(
  db: Db,
  style: TeamStyle,
): Promise<Competition[]> {
  return db
    .select()
    .from(competitions)
    .where(and(eq(competitions.type, "eternal"), eq(competitions.style, style)))
    .orderBy(competitions.createdAt);
}

/**
 * Resolve a league a team is being entered into, refusing a mismatched game.
 * Returns null for "no league", which is a legitimate choice.
 */
export async function resolveJoinableLeague(
  db: Db,
  leagueId: string | null | undefined,
  style: TeamStyle,
): Promise<{ league: Competition | null; error?: string }> {
  if (!leagueId) return { league: null };
  const league = await db.query.competitions.findFirst({
    where: and(eq(competitions.id, leagueId), eq(competitions.type, "eternal")),
  });
  if (!league) return { league: null, error: "That league no longer exists." };
  if (league.style !== style) {
    return {
      league: null,
      error: `${league.name} plays ${league.style === "sevens" ? "Sevens" : "eleven-a-side"}, so a ${style === "sevens" ? "Sevens" : "eleven-a-side"} team cannot join it.`,
    };
  }
  return { league };
}

/** The host a request arrived on, e.g. "co.bb-league.com". */
export function hostOf(request: Request): string {
  try {
    return new URL(request.url).host;
  } catch {
    return "";
  }
}

/**
 * The league this request belongs to, or null when the host serves none (the
 * apex domain, which shows the directory instead).
 *
 * The single-league fallback is what keeps local development working: there is
 * no `localhost:5173` row to match, and an install with exactly one league has
 * no ambiguity to resolve. As soon as a second league exists the host must
 * decide, because guessing would show a coach the wrong community's ladder.
 */
export async function resolveLeague(
  db: Db,
  request: Request,
): Promise<Competition | null> {
  const host = hostOf(request);
  if (host) {
    const byHost = await db.query.competitions.findFirst({
      where: and(eq(competitions.hostname, host), eq(competitions.type, "eternal")),
    });
    if (byHost) return byHost;
  }
  const all = await listLeagues(db);
  if (all.length === 1) return all[0] ?? null;
  // Several leagues and none claims this host: the apex, or a stray hostname.
  return null;
}

/**
 * The league for a request, creating a first one if the install is empty.
 *
 * `creatorId` only fills the `owner_id` audit column — ownership grants no
 * authority (that lives in `competition_commissioners`), so it is safe for
 * whichever coach happens to register the first team to bring a league into
 * existence.
 */
export async function getOrCreateLeague(
  db: Db,
  request: Request,
  creatorId: string,
): Promise<Competition> {
  const existing = await resolveLeague(db, request);
  if (existing) return existing;

  const host = hostOf(request);
  try {
    const inserted = await db
      .insert(competitions)
      .values({
        type: "eternal",
        name: ETERNAL_LEAGUE_NAME,
        format: "eternal",
        // Claim the host it was created on, so it keeps answering there.
        hostname: host || null,
        ownerId: creatorId,
        status: "active",
      })
      .returning();
    if (inserted[0]) return inserted[0];
  } catch {
    // Unique-hostname violation: someone else created it between read and write.
  }

  const raced = await resolveLeague(db, request);
  if (!raced) throw new Error("Could not resolve or create a league.");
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
  /** Eleven-a-side or Sevens — inherited from the league. */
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
 * Load one league's teams (with CTV) and matches in a single pass.
 *
 * The ladder, the hub and the challenge screen all need the same join of teams
 * → players → owner, and CTV is a pure function of a team's players plus its
 * staff, so it is computed here rather than stored. Community-scale data (tens
 * of teams, hundreds of players) makes a few scoped scans cheaper than per-team
 * queries.
 *
 * Passing a null league yields an empty snapshot rather than every league's
 * teams pooled together — the apex has no ladder of its own.
 */
export async function loadLeagueSnapshot(
  db: Db,
  league: Competition | null,
): Promise<LeagueSnapshot> {
  if (!league) return { league: null, teams: [], matches: [] };

  const [allTeams, allMatches, allUsers] = await Promise.all([
    db.select().from(teams).where(eq(teams.competitionId, league.id)),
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
      .from(matches)
      .where(eq(matches.competitionId, league.id)),
    db.select({ id: users.id, handle: users.handle }).from(users),
  ]);

  const teamIds = allTeams.map((t) => t.id);
  const allPlayers = teamIds.length
    ? await db
        .select({
          teamId: players.teamId,
          baseCost: players.baseCost,
          advancements: players.advancements,
          dead: players.dead,
          departed: players.departed,
          missingGames: players.missingGames,
        })
        .from(players)
        .where(inArray(players.teamId, teamIds))
    : [];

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
    // they neither add to its value nor can be fielded by it. Dead players are
    // excluded from the value too (see computeCtv) but still counted here as
    // part of the squad's history.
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
        onRoster,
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

/** Summary of a league for the directory: identity plus how busy it is. */
export interface LeagueCard {
  id: string;
  name: string;
  hostname: string | null;
  style: TeamStyle;
  teamCount: number;
  gamesPlayed: number;
}

/** Every league with its headline counts, for the apex directory page. */
export async function leagueDirectory(db: Db): Promise<LeagueCard[]> {
  const [leagues, teamRows, matchRows] = await Promise.all([
    listLeagues(db),
    db
      .select({ id: teams.id, competitionId: teams.competitionId })
      .from(teams)
      .where(isNotNull(teams.competitionId)),
    db
      .select({ competitionId: matches.competitionId, state: matches.state })
      .from(matches),
  ]);

  const teamsPer = new Map<string, number>();
  for (const t of teamRows) {
    if (!t.competitionId) continue;
    teamsPer.set(t.competitionId, (teamsPer.get(t.competitionId) ?? 0) + 1);
  }
  const gamesPer = new Map<string, number>();
  for (const m of matchRows) {
    if (m.state !== "committed") continue;
    gamesPer.set(m.competitionId, (gamesPer.get(m.competitionId) ?? 0) + 1);
  }

  return leagues.map((l) => ({
    id: l.id,
    name: l.name,
    hostname: l.hostname,
    style: l.style,
    teamCount: teamsPer.get(l.id) ?? 0,
    gamesPlayed: gamesPer.get(l.id) ?? 0,
  }));
}
