/**
 * League/tournament standings — pure, so it is unit-testable without a DB.
 *
 * Only COMMITTED matches with recorded scores count toward the table (a match
 * only reaches `committed` after both coaches confirm the result). Points follow
 * the common Blood Bowl league convention: win 3, draw 1, loss 0; ties are
 * broken by touchdown difference then touchdowns scored.
 */
import type { MatchState } from "~/lib/match/state.ts";

export interface StandingMatchRef {
  homeTeamId: string;
  awayTeamId: string;
  homeScore: number | null;
  awayScore: number | null;
  state: MatchState;
}

export interface StandingRow {
  rank: number;
  teamId: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  touchdownsFor: number;
  touchdownsAgainst: number;
  points: number;
}

const WIN_POINTS = 3;
const DRAW_POINTS = 1;

function blankRow(teamId: string): StandingRow {
  return {
    rank: 0,
    teamId,
    played: 0,
    won: 0,
    drawn: 0,
    lost: 0,
    touchdownsFor: 0,
    touchdownsAgainst: 0,
    points: 0,
  };
}

/** True once a match has a final, counted result. */
function isCounted(m: StandingMatchRef): boolean {
  return m.state === "committed" && m.homeScore !== null && m.awayScore !== null;
}

/**
 * Build the standings table for `teamIds` from the given matches. Every listed
 * team appears (with a zeroed row if it has no counted games).
 */
export function computeStandings(
  teamIds: string[],
  matches: StandingMatchRef[],
): StandingRow[] {
  const rows = new Map<string, StandingRow>();
  for (const id of teamIds) rows.set(id, blankRow(id));

  for (const m of matches) {
    if (!isCounted(m)) continue;
    const home = rows.get(m.homeTeamId);
    const away = rows.get(m.awayTeamId);
    if (!home || !away) continue; // match references a team outside this table
    const hs = m.homeScore as number;
    const as = m.awayScore as number;

    home.played++;
    away.played++;
    home.touchdownsFor += hs;
    home.touchdownsAgainst += as;
    away.touchdownsFor += as;
    away.touchdownsAgainst += hs;

    if (hs > as) {
      home.won++;
      home.points += WIN_POINTS;
      away.lost++;
    } else if (hs < as) {
      away.won++;
      away.points += WIN_POINTS;
      home.lost++;
    } else {
      home.drawn++;
      away.drawn++;
      home.points += DRAW_POINTS;
      away.points += DRAW_POINTS;
    }
  }

  const ordered = [...rows.values()].sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    const aDiff = a.touchdownsFor - a.touchdownsAgainst;
    const bDiff = b.touchdownsFor - b.touchdownsAgainst;
    if (bDiff !== aDiff) return bDiff - aDiff;
    if (b.touchdownsFor !== a.touchdownsFor) {
      return b.touchdownsFor - a.touchdownsFor;
    }
    return a.teamId.localeCompare(b.teamId);
  });

  ordered.forEach((row, i) => {
    row.rank = i + 1;
  });
  return ordered;
}

/** Total counted games in a set of standings (0 → show a "—" standing). */
export function totalPlayed(rows: StandingRow[]): number {
  return rows.reduce((sum, r) => sum + r.played, 0);
}

export function standingForTeam(
  rows: StandingRow[],
  teamId: string,
): StandingRow | undefined {
  return rows.find((r) => r.teamId === teamId);
}
