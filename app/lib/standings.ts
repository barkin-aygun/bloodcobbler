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

/** Tiebreakers applied (in order) AFTER points; teamId is the final fallback. */
export type Tiebreaker = "tdDiff" | "tdFor" | "wins";

export interface StandingsConfig {
  win: number;
  draw: number;
  loss: number;
  tiebreakers: Tiebreaker[];
}

export const DEFAULT_STANDINGS_CONFIG: StandingsConfig = {
  win: 3,
  draw: 1,
  loss: 0,
  tiebreakers: ["tdDiff", "tdFor"],
};

const tieValue: Record<Tiebreaker, (r: StandingRow) => number> = {
  tdDiff: (r) => r.touchdownsFor - r.touchdownsAgainst,
  tdFor: (r) => r.touchdownsFor,
  wins: (r) => r.won,
};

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
  config: StandingsConfig = DEFAULT_STANDINGS_CONFIG,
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
      home.points += config.win;
      away.lost++;
      away.points += config.loss;
    } else if (hs < as) {
      away.won++;
      away.points += config.win;
      home.lost++;
      home.points += config.loss;
    } else {
      home.drawn++;
      away.drawn++;
      home.points += config.draw;
      away.points += config.draw;
    }
  }

  const ordered = [...rows.values()].sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    for (const tb of config.tiebreakers) {
      const diff = tieValue[tb](b) - tieValue[tb](a);
      if (diff !== 0) return diff;
    }
    return a.teamId.localeCompare(b.teamId);
  });

  ordered.forEach((row, i) => {
    row.rank = i + 1;
  });
  return ordered;
}

export interface ContentionRow extends StandingRow {
  /** Within the playoff cutoff on current standings. */
  inPlayoffs: boolean;
  /** Cannot mathematically reach the cutoff points, given games remaining. */
  eliminated: boolean;
}

/**
 * Annotate standings with playoff contention. A team is "in playoffs" if its
 * rank is within `playoffSpots`; "eliminated" if even winning all its remaining
 * games can't reach the current cutoff team's points.
 */
export function annotateContention(
  rows: StandingRow[],
  playoffSpots: number,
  remainingByTeam: Record<string, number>,
  winPoints: number,
): ContentionRow[] {
  const cutoff = rows[Math.min(playoffSpots, rows.length) - 1];
  const cutoffPoints = cutoff ? cutoff.points : 0;
  return rows.map((r) => {
    const maxPossible = r.points + (remainingByTeam[r.teamId] ?? 0) * winPoints;
    return {
      ...r,
      inPlayoffs: playoffSpots > 0 && r.rank <= playoffSpots,
      eliminated: playoffSpots > 0 && r.rank > playoffSpots && maxPossible < cutoffPoints,
    };
  });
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
