/**
 * Who may start a league, and how many.
 *
 * Anyone signed in may create one — a league is a database row, not a deploy
 * (see league-url.ts), so there is nothing to ration except abuse of the
 * namespace. The cap is therefore per-user rather than per-role: two leagues
 * each, which covers the real case of a community running an eleven-a-side
 * ladder and a Sevens one alongside it, and an admin raises `users.leagueLimit`
 * for anyone who genuinely needs more.
 *
 * Pure on purpose: the count comes from the caller (see leagueCountFor in
 * eternal.server.ts) so the decision itself is exhaustively testable.
 *
 * The second half of this file is the other side of the same coin: which league
 * a TEAM may join, and when it may move.
 */
import type { TeamStyle } from "./rules/index.ts";

/** Leagues a coach may create before an admin has to raise their limit. */
export const DEFAULT_LEAGUE_LIMIT = 2;

/** What the cap needs to know about the would-be commissioner. */
export interface LeagueCreator {
  role: "admin" | "player";
  /** This user's personal cap. Defaults to DEFAULT_LEAGUE_LIMIT in the schema. */
  leagueLimit: number;
}

export interface LeagueAllowance {
  allowed: boolean;
  /** Leagues this user has already created. */
  owned: number;
  /** Their cap, or null when uncapped (admins). */
  limit: number | null;
  /** How many more they may create, or null when uncapped. */
  remaining: number | null;
  /** Why not, when they may not. Null when they may. */
  reason: string | null;
}

/**
 * Whether `user` may create another league, having already created `owned`.
 *
 * Admins are uncapped: they can already edit every league on the site, so a
 * limit on making one would stop nothing. A negative or non-integer limit is
 * treated as zero rather than trusted — the number reaches here from a column
 * an admin types into.
 */
export function leagueAllowance(
  user: LeagueCreator,
  owned: number,
): LeagueAllowance {
  if (user.role === "admin") {
    return { allowed: true, owned, limit: null, remaining: null, reason: null };
  }

  const limit = Math.max(0, Math.floor(user.leagueLimit) || 0);
  const remaining = Math.max(0, limit - owned);
  if (remaining > 0) {
    return { allowed: true, owned, limit, remaining, reason: null };
  }

  return {
    allowed: false,
    owned,
    limit,
    remaining: 0,
    reason:
      limit === 0
        ? "You cannot create leagues. An admin can grant you one."
        : `You have created ${owned} of the ${limit} ${limit === 1 ? "league" : "leagues"} you may run. An admin can raise your limit.`,
  };
}

// ---------------------------------------------------------------------------
// Joining a league
// ---------------------------------------------------------------------------

/** What deciding a move needs to know about the team. */
export interface JoiningTeam {
  /** Fixed at creation. A team only ever plays its own game. */
  style: TeamStyle;
  /** The league it is in now, or null when unaffiliated. */
  competitionId: string | null;
  /** Committed games it has played. Its record, in other words. */
  gamesPlayed: number;
}

/** The league being joined. Null means "leave, and join nothing". */
export interface JoinTarget {
  id: string;
  name: string;
  style: TeamStyle;
}

export interface JoinDecision {
  ok: boolean;
  /** Why not, when it may not. Null when it may. */
  reason: string | null;
}

const OK: JoinDecision = { ok: true, reason: null };

/**
 * May this team join (or leave) that league?
 *
 * Two rules, and both exist to stop something breaking rather than to make a
 * coach prove anything:
 *
 *  1. **Games are the anchor.** A ladder is computed from the matches of the
 *     teams currently in it (see computeLadder, which skips a match whose teams
 *     it does not hold), so moving a team that has played takes its games out
 *     of that ladder — and with them, its OPPONENTS' wins and losses. A record
 *     would silently rewrite itself across other people's teams. Once a team
 *     has played, it leaves the way the eternal league says: by retiring.
 *  2. **A team plays its own game.** An eleven-a-side side cannot take the
 *     pitch in a Sevens league; its roster would not even be legal there.
 *
 * Everything else is allowed without ceremony: a fresh team joins, switches or
 * unaffiliates as often as its coach likes, because nothing depends on it yet.
 */
export function joinCheck(
  team: JoiningTeam,
  league: JoinTarget | null,
): JoinDecision {
  // Re-submitting the league it is already in changes nothing, so it is always
  // fine — including for a team with a record, which must not be told off for
  // saving a form it did not move.
  if ((league?.id ?? null) === team.competitionId) return OK;

  if (team.gamesPlayed > 0) {
    return {
      ok: false,
      reason: `This team has played ${team.gamesPlayed} ${team.gamesPlayed === 1 ? "game" : "games"}, and its record is part of that ladder. Retire it instead of moving it.`,
    };
  }

  if (league && league.style !== team.style) {
    return {
      ok: false,
      reason: `${league.name} plays ${styleName(league.style)}; this team is built for ${styleName(team.style)}.`,
    };
  }

  return OK;
}

/** Plain-language name of a style, for a sentence rather than a badge. */
function styleName(style: TeamStyle): string {
  return style === "sevens" ? "Sevens" : "eleven-a-side";
}
