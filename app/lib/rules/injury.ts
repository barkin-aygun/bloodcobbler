/**
 * The Blood Bowl 2025 injury sequence: the 2D6 Injury roll, the D16 Casualty
 * table, and the D6 Lasting Injury sub-table.
 *
 * Confirmed against the printed BB2025 rules (2026-07-14). The machine-readable
 * tables live in app/data/bloodygit/advancement_tables.json (`injury`) and the
 * engine is cross-checked against them in data-consistency.test.ts.
 */
import type { Characteristic } from "./types";

// --- 2D6 Injury roll ---------------------------------------------------------

export type InjuryOutcome = "stunned" | "ko" | "badly_hurt" | "casualty";

/**
 * Outcome of the 2D6 Injury roll. Standard: 2-7 Stunned, 8-9 KO, 10-12 Casualty.
 * Stunty players use a harsher table: 2-6 Stunned, 7-8 KO, 9 Badly Hurt,
 * 10-12 Casualty.
 */
export function injuryRoll(total: number, stunty = false): InjuryOutcome {
  if (total < 2 || total > 12) throw new Error(`invalid 2D6 total: ${total}`);
  if (stunty) {
    if (total <= 6) return "stunned";
    if (total <= 8) return "ko";
    if (total === 9) return "badly_hurt";
    return "casualty";
  }
  if (total <= 7) return "stunned";
  if (total <= 9) return "ko";
  return "casualty";
}

// --- D16 Casualty table ------------------------------------------------------

export type CasualtyResult =
  | "badly_hurt"
  | "seriously_hurt"
  | "serious_injury"
  | "lasting_injury"
  | "dead";

interface CasualtyRange {
  min: number;
  max: number;
  result: CasualtyResult;
}

/** The D16 Casualty table ranges (inclusive). */
export const CASUALTY_TABLE: readonly CasualtyRange[] = [
  { min: 1, max: 8, result: "badly_hurt" },
  { min: 9, max: 10, result: "seriously_hurt" },
  { min: 11, max: 12, result: "serious_injury" },
  { min: 13, max: 14, result: "lasting_injury" },
  { min: 15, max: 16, result: "dead" },
];

/** Look up a D16 roll (1-16) on the Casualty table. */
export function casualtyResult(d16: number): CasualtyResult {
  if (d16 < 1 || d16 > 16) throw new Error(`invalid D16 roll: ${d16}`);
  const row = CASUALTY_TABLE.find((r) => d16 >= r.min && d16 <= r.max);
  if (!row) throw new Error(`no Casualty result for ${d16}`);
  return row.result;
}

export interface CasualtyEffect {
  /** Games missed after this game (Badly Hurt returns immediately). */
  missGames: number;
  /** Gains a Niggling Injury (+1 to future injury rolls). */
  niggling: boolean;
  /** Requires a Lasting Injury roll for a −1 characteristic. */
  characteristicLoss: boolean;
  /** Player is removed from the roster permanently. */
  dead: boolean;
}

export const CASUALTY_EFFECTS: Record<CasualtyResult, CasualtyEffect> = {
  badly_hurt: { missGames: 0, niggling: false, characteristicLoss: false, dead: false },
  seriously_hurt: { missGames: 1, niggling: false, characteristicLoss: false, dead: false },
  serious_injury: { missGames: 1, niggling: true, characteristicLoss: false, dead: false },
  lasting_injury: { missGames: 1, niggling: false, characteristicLoss: true, dead: false },
  dead: { missGames: 0, niggling: false, characteristicLoss: false, dead: true },
};

export function effectFor(result: CasualtyResult): CasualtyEffect {
  return CASUALTY_EFFECTS[result];
}

// --- D6 Lasting Injury sub-table ---------------------------------------------

interface LastingInjuryRange {
  min: number;
  max: number;
  characteristic: Characteristic;
}

/** The D6 Lasting Injury sub-table: which characteristic loses 1. */
export const LASTING_INJURY_TABLE: readonly LastingInjuryRange[] = [
  { min: 1, max: 2, characteristic: "AV" },
  { min: 3, max: 3, characteristic: "MA" },
  { min: 4, max: 4, characteristic: "PA" },
  { min: 5, max: 5, characteristic: "AG" },
  { min: 6, max: 6, characteristic: "ST" },
];

/** Look up a D6 roll (1-6) on the Lasting Injury sub-table. */
export function lastingInjury(d6: number): Characteristic {
  if (d6 < 1 || d6 > 6) throw new Error(`invalid D6 roll: ${d6}`);
  const row = LASTING_INJURY_TABLE.find((r) => d6 >= r.min && d6 <= r.max);
  if (!row) throw new Error(`no Lasting Injury for ${d6}`);
  return row.characteristic;
}
