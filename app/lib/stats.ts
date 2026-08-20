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

export type ResultChar = "W" | "D" | "L";

/** A team's committed results in the given order (oldest→newest as passed in). */
export function resultsForTeam(
  teamId: string,
  matches: { homeTeamId: string; awayTeamId: string; homeScore: number | null; awayScore: number | null; state: string }[],
): ResultChar[] {
  const out: ResultChar[] = [];
  for (const m of matches) {
    if (m.state !== "committed" || m.homeScore === null || m.awayScore === null) continue;
    const isHome = m.homeTeamId === teamId;
    const isAway = m.awayTeamId === teamId;
    if (!isHome && !isAway) continue;
    const my = isHome ? m.homeScore : m.awayScore;
    const opp = isHome ? m.awayScore : m.homeScore;
    out.push(my > opp ? "W" : my < opp ? "L" : "D");
  }
  return out;
}

export interface Streak {
  kind: ResultChar | "none";
  length: number;
}

/** Current streak = the run of identical results at the end of the list. */
export function currentStreak(results: ResultChar[]): Streak {
  if (results.length === 0) return { kind: "none", length: 0 };
  const last = results[results.length - 1]!;
  let n = 0;
  for (let i = results.length - 1; i >= 0 && results[i] === last; i--) n++;
  return { kind: last, length: n };
}

/**
 * How many players each team has lost to Blood Bowl Sevens' "The Draft".
 *
 * Counted from `players.departed` rather than from the `player.sevens_draft`
 * events, because an event is written for every draft ROLL — most of which the
 * player survives. What a coach asked to see is who actually got signed away.
 *
 * Teams that have lost nobody are left out: a board of zeroes says nothing.
 */
export function draftedByTeam(
  players: { teamId: string; departed: boolean }[],
  teams: { id: string; name: string }[],
): { teamId: string; team: string; lost: number }[] {
  const nameOf = new Map(teams.map((t) => [t.id, t.name]));
  const lost = new Map<string, number>();
  for (const p of players) {
    if (!p.departed) continue;
    lost.set(p.teamId, (lost.get(p.teamId) ?? 0) + 1);
  }
  return [...lost.entries()]
    .map(([teamId, n]) => ({ teamId, team: nameOf.get(teamId) ?? "Unknown team", lost: n }))
    .sort((a, b) => b.lost - a.lost || a.team.localeCompare(b.team));
}

/** Aggregate W-D-L by race (team definition name). */
export function racialRecords(
  teams: { id: string; teamDefName: string }[],
  matches: { homeTeamId: string; awayTeamId: string; homeScore: number | null; awayScore: number | null; state: string }[],
): { race: string; wins: number; draws: number; losses: number }[] {
  const raceOf = new Map(teams.map((t) => [t.id, t.teamDefName]));
  const byRace = new Map<string, { wins: number; draws: number; losses: number }>();
  for (const m of matches) {
    if (m.state !== "committed" || m.homeScore === null || m.awayScore === null) continue;
    for (const side of ["home", "away"] as const) {
      const teamId = side === "home" ? m.homeTeamId : m.awayTeamId;
      const race = raceOf.get(teamId);
      if (!race) continue;
      const my = side === "home" ? m.homeScore : m.awayScore;
      const opp = side === "home" ? m.awayScore : m.homeScore;
      const rec = byRace.get(race) ?? { wins: 0, draws: 0, losses: 0 };
      if (my > opp) rec.wins++;
      else if (my < opp) rec.losses++;
      else rec.draws++;
      byRace.set(race, rec);
    }
  }
  return [...byRace.entries()]
    .map(([race, r]) => ({ race, ...r }))
    .sort((a, b) => b.wins - a.wins || a.race.localeCompare(b.race));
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

export interface HeadToHeadDetail extends HeadToHead {
  games: number;
  aTds: number;
  bTds: number;
}

/** Head-to-head record + touchdowns between two teams (A perspective). */
export function headToHeadDetail(
  teamA: string,
  teamB: string,
  matches: { homeTeamId: string; awayTeamId: string; homeScore: number | null; awayScore: number | null; state: string }[],
): HeadToHeadDetail {
  const d: HeadToHeadDetail = { games: 0, aWins: 0, bWins: 0, draws: 0, aTds: 0, bTds: 0 };
  for (const m of matches) {
    if (m.state !== "committed" || m.homeScore === null || m.awayScore === null) continue;
    const pair = new Set([m.homeTeamId, m.awayTeamId]);
    if (!pair.has(teamA) || !pair.has(teamB)) continue;
    const aScore = m.homeTeamId === teamA ? m.homeScore : m.awayScore;
    const bScore = m.homeTeamId === teamB ? m.homeScore : m.awayScore;
    d.games++;
    d.aTds += aScore;
    d.bTds += bScore;
    if (aScore > bScore) d.aWins++;
    else if (aScore < bScore) d.bWins++;
    else d.draws++;
  }
  return d;
}
