/**
 * Server-side access to the eternal leagues.
 *
 * One Worker serves many leagues — one per community — from ONE origin, and the
 * request's PATH is what picks which: `bb-league.com/league/co` and
 * `bb-league.com/league/co-sevens` are two separate leagues that happen to
 * belong to the same community. `co.bb-league.com` still works, as a 301
 * shorthand onto that path (see app/lib/league-url.ts).
 *
 * The point of the reversal is that a league is now purely a database row.
 * Under host tenancy, standing one up meant a `custom_domain` route, an
 * `APP_ORIGINS` entry and a deploy before the commissioner could do anything.
 *
 * A league remains a row in `competitions`. That is deliberate rather than
 * vestigial: `matches.competition_id` is NOT NULL, and the whole authorization
 * model grants commissioner powers per-competition (see app/lib/authz), so
 * league staff are simply commissioners of their league and every existing
 * guard, commit and cascade path keeps working unchanged.
 *
 * A league's STYLE (11s or Sevens) is a column its commissioner sets — never
 * parsed out of the slug. A community may name its league anything, so the slug
 * is an address, not a fact about the rules.
 */
import { and, count, eq, inArray, isNotNull, ne, or } from "drizzle-orm";

import { canEditTeam } from "~/lib/authz/authz.ts";
import { requireAuthContext } from "~/lib/authz/guards.server.ts";
import { getDb, type Db } from "~/lib/db/index.ts";
import { computeCtv } from "~/lib/teams.ts";
import {
  competitionCommissioners,
  competitions,
  matches,
  players,
  teams,
  users,
  type Competition,
  type Team,
} from "~/lib/db/schema.ts";
import type { LadderMatchRef, LadderTeamRef } from "~/lib/eternal.ts";
import type { TeamStyle } from "~/lib/rules/index.ts";
import { isValidSlug, slugify } from "~/lib/league-url.ts";
import {
  joinCheck,
  leagueAllowance,
  type JoinDecision,
  type LeagueAllowance,
  type LeagueCreator,
} from "~/lib/leagues.ts";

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

/**
 * The league at this slug, or null when no league claims it.
 *
 * Unlike the host lookup this replaced, there is no guessing left to do: the
 * slug is in the URL the coach asked for, so a miss is a 404 rather than a
 * fallback to somebody else's ladder.
 */
export async function leagueBySlug(
  db: Db,
  slug: string | null | undefined,
): Promise<Competition | null> {
  if (!slug || !isValidSlug(slug)) return null;
  const found = await db.query.competitions.findFirst({
    where: and(eq(competitions.slug, slug), eq(competitions.type, "eternal")),
  });
  return found ?? null;
}

/**
 * The only league on this install, or null when there are none or several.
 *
 * This is what keeps a single-community install (and local development) from
 * having to know its own slug: with exactly one league there is nothing to
 * disambiguate, so `/` can show its hub directly. As soon as a second exists
 * the caller must say which, because guessing would show a coach the wrong
 * community's ladder.
 */
export async function soleLeague(db: Db): Promise<Competition | null> {
  const all = await listLeagues(db);
  return all.length === 1 ? (all[0] ?? null) : null;
}

/**
 * The league a non-league-scoped page should default to: an explicit `?league=`
 * slug when given, otherwise the sole league if this install has just one.
 *
 * Used by the pages that need a league but are not addressed by one — creating
 * a team, registering a squad, issuing a challenge.
 */
export async function preferredLeague(
  db: Db,
  request: Request,
): Promise<Competition | null> {
  const slug = new URL(request.url).searchParams.get("league");
  if (slug) return leagueBySlug(db, slug);
  return soleLeague(db);
}

// ---------------------------------------------------------------------------
// Creating a league
// ---------------------------------------------------------------------------

/** Leagues this user has created. What the per-user cap counts. */
export async function leagueCountFor(db: Db, userId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(competitions)
    .where(
      and(eq(competitions.type, "eternal"), eq(competitions.ownerId, userId)),
    );
  return row?.n ?? 0;
}

/**
 * Whether this user may start another league, and how many they have left.
 *
 * Counts what they CREATED, not what they commission: being handed the keys to
 * somebody else's league costs them nothing, so it should not use up their own
 * allowance.
 */
export async function leagueAllowanceFor(
  db: Db,
  user: LeagueCreator & { id: string },
): Promise<LeagueAllowance> {
  return leagueAllowance(user, await leagueCountFor(db, user.id));
}

/** Whether any OTHER league already answers at this address. */
export async function slugTaken(
  db: Db,
  slug: string,
  exceptId?: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: competitions.id })
    .from(competitions)
    .where(
      exceptId
        ? and(eq(competitions.slug, slug), ne(competitions.id, exceptId))
        : eq(competitions.slug, slug),
    )
    .limit(1);
  return Boolean(row);
}

/** True for a SQLite/D1 unique-constraint failure, however deeply wrapped. */
function isUniqueViolation(error: unknown): boolean {
  for (let e: unknown = error, depth = 0; e && depth < 5; depth++) {
    if (String((e as { message?: unknown }).message ?? e).includes("UNIQUE")) {
      return true;
    }
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * Create an eternal league and make its creator the commissioner.
 *
 * The commissioner ROW is the point: `competitions.ownerId` is an audit field
 * only, and every guard in app/lib/authz asks whether the user commissions this
 * competition. Writing just one of the two would leave a league nobody can
 * administer, so they go in together — D1 has no interactive transactions, but
 * `batch` applies both statements or neither.
 *
 * The caller is responsible for the cap and for validating the slug; this
 * refuses a taken address as a last line of defence against two commissioners
 * claiming one at the same moment.
 */
export async function createLeague(
  db: Db,
  input: { name: string; slug: string; style: TeamStyle; ownerId: string },
): Promise<{ league?: Competition; error?: string }> {
  const id = crypto.randomUUID();
  const values = {
    id,
    type: "eternal" as const,
    format: "eternal",
    name: input.name,
    slug: input.slug,
    style: input.style,
    ownerId: input.ownerId,
    status: "active" as const,
  };

  try {
    await db.batch([
      db.insert(competitions).values(values),
      db
        .insert(competitionCommissioners)
        .values({ competitionId: id, userId: input.ownerId }),
    ]);
  } catch (e) {
    // `one_league_per_slug` is the only unique constraint either insert can
    // trip, and it means somebody claimed the address between our check and
    // this write. Drizzle wraps the driver error, so look down the cause chain
    // rather than at the top-level message alone.
    if (isUniqueViolation(e)) {
      return { error: `Another league already answers at /league/${input.slug}.` };
    }
    throw e;
  }

  const league = await db.query.competitions.findFirst({
    where: eq(competitions.id, id),
  });
  return league ? { league } : { error: "The league could not be created." };
}

/**
 * A free address derived from a league's name — `co`, then `co-2`, `co-3`, …
 *
 * Only a suggestion for the creation form: the commissioner sees it and may
 * type something else before submitting. Returns "" when the name yields no
 * usable slug at all, which is the form's cue to ask for one outright.
 */
export async function suggestSlug(db: Db, name: string): Promise<string> {
  const base = slugify(name);
  if (!base) return "";
  for (let n = 1; n <= 50; n++) {
    const candidate = n === 1 ? base : `${base}-${n}`.slice(0, 63);
    if (isValidSlug(candidate) && !(await slugTaken(db, candidate))) {
      return candidate;
    }
  }
  return "";
}

// ---------------------------------------------------------------------------
// Joining a league
// ---------------------------------------------------------------------------

/** Committed games a team has played — its record, wherever it played it. */
export async function gamesPlayedBy(db: Db, teamId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(matches)
    .where(
      and(
        eq(matches.state, "committed"),
        or(eq(matches.homeTeamId, teamId), eq(matches.awayTeamId, teamId)),
      ),
    );
  return row?.n ?? 0;
}

/** A coach's team as the join pickers show it. */
export interface JoinableTeam {
  id: string;
  displayName: string;
  teamDefName: string;
  style: TeamStyle;
  competitionId: string | null;
  gamesPlayed: number;
  retired: boolean;
  /** Already in the league being offered. */
  member: boolean;
  /** Free to move: nothing depends on where it plays yet. */
  movable: boolean;
}

/**
 * A coach's teams, sorted for a "join this league" picker.
 *
 * Everything the picker needs to avoid asking the coach a question they should
 * not have to answer: which of their teams are already here, which could move,
 * and which are the wrong game entirely. Callers filter; nothing is hidden at
 * this level, because the team page needs the same facts for one team.
 */
export async function coachTeamsFor(
  db: Db,
  userId: string,
  league: Competition | null,
): Promise<JoinableTeam[]> {
  const mine = await db.select().from(teams).where(eq(teams.ownerId, userId));
  if (mine.length === 0) return [];

  // One scan of the coach's committed games rather than a count per team.
  const ids = mine.map((t) => t.id);
  const played = await db
    .select({ home: matches.homeTeamId, away: matches.awayTeamId })
    .from(matches)
    .where(
      and(
        eq(matches.state, "committed"),
        or(inArray(matches.homeTeamId, ids), inArray(matches.awayTeamId, ids)),
      ),
    );
  const mineIds = new Set(ids);
  const games = new Map<string, number>();
  for (const m of played) {
    // A game between two of this coach's own teams counts for both of them.
    for (const id of [m.home, m.away]) {
      if (mineIds.has(id)) games.set(id, (games.get(id) ?? 0) + 1);
    }
  }

  return mine
    .map((t) => {
      const gamesPlayed = games.get(t.id) ?? 0;
      return {
        id: t.id,
        displayName: t.displayName,
        teamDefName: t.teamDefName,
        style: t.style,
        competitionId: t.competitionId,
        gamesPlayed,
        retired: t.retired,
        member: Boolean(league) && t.competitionId === league!.id,
        movable: gamesPlayed === 0,
      };
    })
    .sort(
      (a, b) =>
        Number(b.member) - Number(a.member) ||
        Number(a.retired) - Number(b.retired) ||
        a.displayName.localeCompare(b.displayName),
    );
}

/**
 * The team behind a "join" form, if the signed-in user may move it.
 *
 * Both join forms — the ladder's team picker and the team page's own control —
 * land on this: signed in, and allowed to edit the team (its coach, an admin,
 * or a commissioner of the league it is in). Throws the redirect/403 rather
 * than returning a flag, so a caller cannot forget to check.
 */
export async function requireMovableTeam(
  request: Request,
  env: Env,
  teamId: string,
): Promise<{ db: Db; team: Team }> {
  const db = getDb(env);
  const team = await db.query.teams.findFirst({ where: eq(teams.id, teamId) });
  if (!team) throw new Response("Team not found", { status: 404 });

  const { ctx } = await requireAuthContext(request, env);
  if (
    !canEditTeam(ctx, { ownerId: team.ownerId, competitionId: team.competitionId })
  ) {
    throw new Response("Forbidden", { status: 403 });
  }
  return { db, team };
}

/**
 * Move a team into a league (or out of every league, with a null target).
 *
 * The ONE path that writes `teams.competition_id`: the league page, the team
 * page and the manage page all come through here, so the rules in joinCheck()
 * cannot be true on one screen and false on another.
 */
export async function setTeamLeague(
  db: Db,
  team: { id: string; style: TeamStyle; competitionId: string | null },
  leagueId: string | null,
): Promise<JoinDecision & { league: Competition | null }> {
  let league: Competition | null = null;
  if (leagueId) {
    league = await leagueBySlugOrId(db, leagueId);
    if (!league) {
      return { ok: false, reason: "That league no longer exists.", league: null };
    }
  }

  const decision = joinCheck(
    {
      style: team.style,
      competitionId: team.competitionId,
      gamesPlayed: await gamesPlayedBy(db, team.id),
    },
    league && { id: league.id, name: league.name, style: league.style },
  );
  if (!decision.ok) return { ...decision, league };

  if ((league?.id ?? null) !== team.competitionId) {
    await db
      .update(teams)
      .set({ competitionId: league?.id ?? null, updatedAt: new Date() })
      .where(eq(teams.id, team.id));
  }
  return { ...decision, league };
}

/**
 * A league by id OR slug. Forms are the reason: the league page knows its slug
 * and a picker knows the ids, and neither should have to translate.
 */
export async function leagueBySlugOrId(
  db: Db,
  key: string,
): Promise<Competition | null> {
  const found = await db.query.competitions.findFirst({
    where: and(
      eq(competitions.type, "eternal"),
      or(eq(competitions.id, key), eq(competitions.slug, key)),
    ),
  });
  return found ?? null;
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
          firedAt: players.firedAt,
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
    // A player poached by Sevens' "The Draft" is no longer on the roster, and
    // neither is one their coach fired: neither adds to the team's value nor
    // can be fielded by it. Dead players are excluded from the value too (see
    // computeCtv) but still counted here as part of the squad's history.
    const onRoster = roster.filter((p) => !p.departed && p.firedAt === null);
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
  slug: string;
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
    slug: l.slug,
    style: l.style,
    teamCount: teamsPer.get(l.id) ?? 0,
    gamesPlayed: gamesPer.get(l.id) ?? 0,
  }));
}
