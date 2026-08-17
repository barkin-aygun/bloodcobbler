/**
 * The Eternal League — pure domain logic for a perpetual, fixture-free league.
 *
 * An eternal league has no seasons, rounds, fixtures or playoffs. Coaches keep
 * many teams; any team may challenge any other at any time; teams may be
 * registered at whatever progression their coach likes. Two consequences shape
 * everything here:
 *
 *  1. **Teams play unequal numbers of games**, so a cumulative points table is
 *     meaningless (it just rewards whoever plays most). The ladder therefore
 *     ranks by points PER GAME, and a team is only ranked once it has played
 *     `MIN_RANKED_GAMES`; before that it is listed as *provisional*.
 *  2. **Teams are of unequal strength by design**, so Current Team Value is the
 *     comparison axis rather than a division or a seeding. `matchup()` turns a
 *     CTV gap into the underdog's petty cash (the BB2025 rule) plus a plain
 *     description of how lopsided the game is.
 *
 * Everything in this module is pure so it can be unit-tested without a DB and
 * reused for instant client-side previews.
 */
import { pettyCash } from "~/lib/inducements.ts";
import type { MatchState } from "~/lib/match/state.ts";
import {
  ELEVENS,
  rulesetFor,
  TEAM_STYLES,
  type Ruleset,
  type TeamStyle,
} from "~/lib/rules/index.ts";

/** Games a team must have played before it is ranked rather than provisional. */
export const MIN_RANKED_GAMES = 5;

/** League points, per the common Blood Bowl convention. */
export const LADDER_POINTS = { win: 3, draw: 1, loss: 0 } as const;

// ---------------------------------------------------------------------------
// Ladder
// ---------------------------------------------------------------------------

/** The committed-result fields the ladder needs from a match row. */
export interface LadderMatchRef {
  homeTeamId: string;
  awayTeamId: string;
  homeScore: number | null;
  awayScore: number | null;
  state: MatchState;
}

/** A team as the ladder sees it: identity plus its current power level. */
export interface LadderTeamRef {
  id: string;
  /** Current Team Value in gp (see computeCtv). */
  ctv: number;
  /** Retired teams keep their history but drop out of the live ladder. */
  retired?: boolean;
  /**
   * Which game the team is built for. Optional, defaulting to eleven-a-side,
   * so rows written before styles existed (and the DB column's own default)
   * mean the same thing.
   */
  style?: TeamStyle;
}

/** A team's style, treating "not recorded" as the eleven-a-side default. */
export function styleOf(team: { style?: TeamStyle }): TeamStyle {
  return team.style ?? "elevens";
}

export interface LadderRow {
  /** 1-based ladder position, or null while the team is provisional. */
  rank: number | null;
  teamId: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  touchdownsFor: number;
  touchdownsAgainst: number;
  points: number;
  /** Points per game — the ranking key. 0 when nothing has been played. */
  pointsPerGame: number;
  /** Fraction of games won, 0..1. */
  winRate: number;
  ctv: number;
  /** True until the team reaches MIN_RANKED_GAMES; such rows sort last. */
  provisional: boolean;
  retired: boolean;
  style: TeamStyle;
}

/** True once a match has a final, counted result. */
function isCounted(m: LadderMatchRef): boolean {
  return m.state === "committed" && m.homeScore !== null && m.awayScore !== null;
}

function blankRow(team: LadderTeamRef): LadderRow {
  return {
    rank: null,
    teamId: team.id,
    played: 0,
    won: 0,
    drawn: 0,
    lost: 0,
    touchdownsFor: 0,
    touchdownsAgainst: 0,
    points: 0,
    pointsPerGame: 0,
    winRate: 0,
    ctv: team.ctv,
    provisional: true,
    retired: team.retired ?? false,
    style: styleOf(team),
  };
}

/**
 * Build the eternal-league ladder.
 *
 * Ranked teams (>= MIN_RANKED_GAMES) come first, ordered by points per game,
 * then win rate, then touchdown difference, then games played — a team that has
 * sustained its rate over more games edges one that has not. Provisional and
 * retired teams follow, still carrying their full record.
 *
 * `minRankedGames` is a parameter so a young league can lower the bar.
 */
export function computeLadder(
  teams: LadderTeamRef[],
  matches: LadderMatchRef[],
  minRankedGames: number = MIN_RANKED_GAMES,
): LadderRow[] {
  const rows = new Map<string, LadderRow>();
  for (const t of teams) rows.set(t.id, blankRow(t));

  for (const m of matches) {
    if (!isCounted(m)) continue;
    const home = rows.get(m.homeTeamId);
    const away = rows.get(m.awayTeamId);
    if (!home || !away) continue; // references a team outside this ladder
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
      home.points += LADDER_POINTS.win;
      away.lost++;
      away.points += LADDER_POINTS.loss;
    } else if (hs < as) {
      away.won++;
      away.points += LADDER_POINTS.win;
      home.lost++;
      home.points += LADDER_POINTS.loss;
    } else {
      home.drawn++;
      away.drawn++;
      home.points += LADDER_POINTS.draw;
      away.points += LADDER_POINTS.draw;
    }
  }

  for (const row of rows.values()) {
    row.pointsPerGame = row.played === 0 ? 0 : row.points / row.played;
    row.winRate = row.played === 0 ? 0 : row.won / row.played;
    row.provisional = row.played < minRankedGames;
  }

  const tdDiff = (r: LadderRow) => r.touchdownsFor - r.touchdownsAgainst;
  const ordered = [...rows.values()].sort((a, b) => {
    // Retired teams sink below active ones; provisional below ranked.
    if (a.retired !== b.retired) return a.retired ? 1 : -1;
    if (a.provisional !== b.provisional) return a.provisional ? 1 : -1;
    if (b.pointsPerGame !== a.pointsPerGame) {
      return b.pointsPerGame - a.pointsPerGame;
    }
    if (b.winRate !== a.winRate) return b.winRate - a.winRate;
    if (tdDiff(b) !== tdDiff(a)) return tdDiff(b) - tdDiff(a);
    if (b.played !== a.played) return b.played - a.played;
    return a.teamId.localeCompare(b.teamId);
  });

  let rank = 0;
  for (const row of ordered) {
    // Only active, non-provisional teams take a ladder position.
    row.rank = row.provisional || row.retired ? null : ++rank;
  }
  return ordered;
}

/**
 * One ladder per team style.
 *
 * Eleven-a-side and Sevens are different games played on different pitches, so
 * their teams never meet and a single combined table would rank sides that
 * cannot play each other. Each style is therefore ranked among its own — a 7s
 * team is 3rd in the 7s ladder, not 27th overall — and each reaches
 * `minRankedGames` independently.
 */
export function laddersByStyle(
  teams: LadderTeamRef[],
  matches: LadderMatchRef[],
  minRankedGames: number = MIN_RANKED_GAMES,
): Record<TeamStyle, LadderRow[]> {
  const out = {} as Record<TeamStyle, LadderRow[]>;
  for (const style of TEAM_STYLES) {
    const inStyle = teams.filter((t) => styleOf(t) === style);
    // Matches are already style-pure (a cross-style game cannot be created),
    // and computeLadder ignores matches referencing teams outside its set.
    out[style] = computeLadder(inStyle, matches, minRankedGames);
  }
  return out;
}

export function ladderRowFor(
  rows: LadderRow[],
  teamId: string,
): LadderRow | undefined {
  return rows.find((r) => r.teamId === teamId);
}

/** Format a W-D-L record compactly, e.g. "7-2-3". */
export function formatRecord(row: {
  won: number;
  drawn: number;
  lost: number;
}): string {
  return `${row.won}-${row.drawn}-${row.lost}`;
}

// ---------------------------------------------------------------------------
// CTV matchups — the comparison that replaces divisions and seeding
// ---------------------------------------------------------------------------

/**
 * How lopsided a matchup is, by CTV gap. The thresholds are presentation-level
 * guidance for coaches picking an opponent — the rules consequence (petty cash)
 * is continuous and applies at any gap.
 */
export type MatchupBalance = "even" | "slight" | "underdog" | "mismatch";

export const BALANCE_THRESHOLDS: Record<
  Exclude<MatchupBalance, "mismatch">,
  number
> = {
  even: 50_000,
  slight: 150_000,
  underdog: 300_000,
};

export function balanceFor(gap: number): MatchupBalance {
  const g = Math.abs(gap);
  if (g <= BALANCE_THRESHOLDS.even) return "even";
  if (g <= BALANCE_THRESHOLDS.slight) return "slight";
  if (g <= BALANCE_THRESHOLDS.underdog) return "underdog";
  return "mismatch";
}

export const BALANCE_LABEL: Record<MatchupBalance, string> = {
  even: "Even match",
  slight: "Slight edge",
  underdog: "Clear underdog",
  mismatch: "Heavy mismatch",
};

export interface Matchup {
  homeCtv: number;
  awayCtv: number;
  /** Absolute CTV gap in gp. */
  gap: number;
  /** Which side is the underdog, or null when the CTVs are equal. */
  underdog: "home" | "away" | null;
  /** Petty cash the underdog receives — equal to the gap (BB2025). */
  pettyCash: number;
  balance: MatchupBalance;
  balanceLabel: string;
}

/**
 * Compare two teams by CTV. This is the eternal league's substitute for
 * divisions: rather than segregating teams by strength, any pairing is legal
 * and the gap is compensated with petty cash for the underdog.
 */
export function matchup(homeCtv: number, awayCtv: number): Matchup {
  const cash = pettyCash(homeCtv, awayCtv);
  const gap = Math.abs(homeCtv - awayCtv);
  const balance = balanceFor(gap);
  return {
    homeCtv,
    awayCtv,
    gap,
    underdog: cash.underdog,
    pettyCash: cash.amount,
    balance,
    balanceLabel: BALANCE_LABEL[balance],
  };
}

/**
 * Rank candidate opponents for a team by how close their CTV is — the
 * "find me a fair game" helper on the challenge screen. Excludes the team
 * itself, any retired team, and any team of the other style: an eleven-a-side
 * side and a Sevens side cannot play each other, so offering the pairing at all
 * would be offering an impossible game. Ties break on team id so the order is
 * stable.
 */
export function opponentsByCloseness<T extends LadderTeamRef>(
  team: LadderTeamRef,
  candidates: T[],
): (T & { gap: number; balance: MatchupBalance })[] {
  const style = styleOf(team);
  return candidates
    .filter((c) => c.id !== team.id && !c.retired && styleOf(c) === style)
    .map((c) => ({
      ...c,
      gap: Math.abs(c.ctv - team.ctv),
      balance: balanceFor(c.ctv - team.ctv),
    }))
    .sort((a, b) => a.gap - b.gap || a.id.localeCompare(b.id));
}

// ---------------------------------------------------------------------------
// Fielding a team
// ---------------------------------------------------------------------------

/** The per-player fields that decide whether someone can take the pitch. */
export interface FieldablePlayer {
  dead: boolean;
  missingGames: number;
}

export interface FieldingCheck {
  /** Players fit to play right now. */
  available: number;
  /** True at 11+ — below that the team fields journeymen to fill the gaps. */
  ok: boolean;
  /** How many journeymen the team must hire for this game. */
  journeymenNeeded: number;
}

/**
 * Whether a roster can field a full team. Missing players do NOT block a game
 * in Blood Bowl — the team hires journeymen up to the field size — so this is
 * advisory, and the challenge screen shows it as a note rather than an error.
 *
 * The threshold is the ruleset's field size: eleven, or seven at Sevens.
 */
export function fieldingCheck(
  players: FieldablePlayer[],
  ruleset: Ruleset = ELEVENS,
): FieldingCheck {
  const available = players.filter(
    (p) => !p.dead && p.missingGames <= 0,
  ).length;
  return {
    available,
    ok: available >= ruleset.fieldSize,
    journeymenNeeded: Math.max(0, ruleset.fieldSize - available),
  };
}

/** Convenience: fielding check for a team by its style. */
export function fieldingCheckFor(
  players: FieldablePlayer[],
  style: TeamStyle | null | undefined,
): FieldingCheck {
  return fieldingCheck(players, rulesetFor(style));
}
