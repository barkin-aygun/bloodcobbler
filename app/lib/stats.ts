/**
 * Stats aggregation (pure) over the append-only match_events log.
 *
 * Tallies per-player counts of the key SPP events (touchdowns, casualties
 * inflicted, completions, interceptions, MVPs) for leaderboards. Head-to-head
 * and streaks are simple derived helpers over committed match results.
 */
import { MATCH_EVENT_TYPES } from "~/lib/db/events.ts";

export interface PlayerTally {
  touchdowns: number;
  casualties: number;
  completions: number;
  interceptions: number;
  mvps: number;
}

function emptyTally(): PlayerTally {
  return { touchdowns: 0, casualties: 0, completions: 0, interceptions: 0, mvps: 0 };
}

const TYPE_TO_KEY: Record<string, keyof PlayerTally> = {
  [MATCH_EVENT_TYPES.touchdown]: "touchdowns",
  [MATCH_EVENT_TYPES.casualty]: "casualties",
  [MATCH_EVENT_TYPES.completion]: "completions",
  [MATCH_EVENT_TYPES.interception]: "interceptions",
  [MATCH_EVENT_TYPES.mvp]: "mvps",
};

/** Tally per-player stat counts from raw match events. */
export function tallyPlayerEvents(
  events: { playerId: string | null; type: string }[],
): Map<string, PlayerTally> {
  const out = new Map<string, PlayerTally>();
  for (const e of events) {
    if (!e.playerId) continue;
    const key = TYPE_TO_KEY[e.type];
    if (!key) continue;
    const t = out.get(e.playerId) ?? emptyTally();
    t[key] += 1;
    out.set(e.playerId, t);
  }
  return out;
}

export interface WinRecord {
  wins: number;
  draws: number;
  losses: number;
}

/** Aggregate W-D-L across a set of teams (e.g. all a coach's teams). */
export function teamsRecord(
  teamIds: string[],
  matches: { homeTeamId: string; awayTeamId: string; homeScore: number | null; awayScore: number | null; state: string }[],
): WinRecord {
  const set = new Set(teamIds);
  const rec: WinRecord = { wins: 0, draws: 0, losses: 0 };
  for (const m of matches) {
    if (m.state !== "committed" || m.homeScore === null || m.awayScore === null) continue;
    for (const side of ["home", "away"] as const) {
      const teamId = side === "home" ? m.homeTeamId : m.awayTeamId;
      if (!set.has(teamId)) continue;
      const my = side === "home" ? m.homeScore : m.awayScore;
      const opp = side === "home" ? m.awayScore : m.homeScore;
      if (my > opp) rec.wins++;
      else if (my < opp) rec.losses++;
      else rec.draws++;
    }
  }
  return rec;
}

/** Head-to-head record (team A perspective) over committed results. */
export interface HeadToHead {
  aWins: number;
  bWins: number;
  draws: number;
}

export function headToHead(
  teamA: string,
  teamB: string,
  matches: { homeTeamId: string; awayTeamId: string; homeScore: number | null; awayScore: number | null; state: string }[],
): HeadToHead {
  const h2h: HeadToHead = { aWins: 0, bWins: 0, draws: 0 };
  for (const m of matches) {
    if (m.state !== "committed" || m.homeScore === null || m.awayScore === null) continue;
    const pair = new Set([m.homeTeamId, m.awayTeamId]);
    if (!pair.has(teamA) || !pair.has(teamB)) continue;
    const aScore = m.homeTeamId === teamA ? m.homeScore : m.awayScore;
    const bScore = m.homeTeamId === teamB ? m.homeScore : m.awayScore;
    if (aScore > bScore) h2h.aWins++;
    else if (aScore < bScore) h2h.bWins++;
    else h2h.draws++;
  }
  return h2h;
}
