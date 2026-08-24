/**
 * Team styles and their rulesets.
 *
 * Bloodcobbler supports two ways to play: the eleven-a-side game and Blood Bowl
 * Sevens. They share every mechanic this app models — the same 31 team rosters,
 * the same skills, the same injury and Team Value maths — and differ only in a
 * short list of numbers plus how players advance. Rather than branching on the
 * style at each call site, both are described by one `Ruleset` record that the
 * engine takes as a parameter.
 *
 * That indirection is deliberate and load-bearing: the Sevens numbers we hold
 * are PROVISIONAL (see ./sevens.ts), so they must be swappable in one file
 * without touching the engine, the routes or the database.
 *
 * A team's style is fixed when it is created. The two are not interchangeable —
 * a Sevens side is drafted against a different budget and roster shape, so it
 * cannot be "converted", and a Sevens team can only ever play another Sevens
 * team.
 */
import { SEVENS } from "./sevens";
import {
  APOTHECARY_COST,
  ASSISTANT_COACH_COST,
  CHEERLEADER_COST,
  DEDICATED_FAN_COST,
  MAX_PLAYERS,
  MIN_PLAYERS,
  STARTING_BUDGET,
} from "./types";

/** Which game a team is built for. Fixed at creation; never converted. */
export type TeamStyle = "elevens" | "sevens";

export const TEAM_STYLES = ["elevens", "sevens"] as const;

/**
 * How a team's players gain advancements.
 *
 * - `spp`   — the standard league game: players bank Star Player Points for
 *             what they do on the pitch and the coach spends them.
 * - `random_skill` — Blood Bowl Sevens: players earn NO SPP at all. After each
 *             game exactly one player gains a randomly-selected skill, and
 *             skilled players risk being poached (see sevens.ts, "The Draft").
 */
export type ProgressionModel = "spp" | "random_skill";

export interface Ruleset {
  style: TeamStyle;
  /** Compact UI label, e.g. "7s". */
  label: string;
  /** Full name for prose and page titles. */
  name: string;
  /** GP available when drafting a rookie team. */
  draftBudget: number;
  /** Players that must be hired when the team is first drafted. */
  minPlayers: number;
  /** Players a team may ever hold on its roster. */
  maxPlayers: number;
  /**
   * Cap on players WITHOUT the Lineman keyword, or null for no cap. Per-position
   * maxima from the team roster still apply on top of this.
   */
  maxNonLinemen: number | null;
  /** Team re-rolls a team may buy. */
  maxRerolls: number;
  /**
   * Flat price of one team re-roll, when a style prices them independently of
   * the roster's printed cost (Sevens: a flat 100,000 GP for every team).
   * Null = the printed cost × `rerollCostMultiplier` (eleven-a-side).
   */
  rerollCost: number | null;
  /** Multiplier applied to the roster's printed re-roll cost when `rerollCost` is null. */
  rerollCostMultiplier: number;
  /** True when re-rolls may ONLY be bought at draft, never afterwards. */
  rerollsAtDraftOnly: boolean;
  assistantCoachCost: number;
  cheerleaderCost: number;
  apothecaryCost: number;
  /** GP one additional Dedicated Fan costs at draft (the first is free). */
  dedicatedFanCost: number;
  /** Most Dedicated Fans a team of this style may hold (11s 6, 7s 5). */
  maxDedicatedFans: number;
  /**
   * Players set up at the start of a drive. Doubles as the journeymen
   * threshold: below this a team hires journeymen up to it.
   */
  fieldSize: number;
  progression: ProgressionModel;
}

/**
 * The eleven-a-side game — the default, and what every team created before
 * styles existed is treated as. Its numbers are the long-standing engine
 * constants in ./types.ts, unchanged.
 */
export const ELEVENS: Ruleset = {
  style: "elevens",
  label: "11s",
  name: "Eleven-a-side",
  draftBudget: STARTING_BUDGET,
  minPlayers: MIN_PLAYERS,
  maxPlayers: MAX_PLAYERS,
  maxNonLinemen: null,
  maxRerolls: 8,
  rerollCost: null,
  rerollCostMultiplier: 1,
  rerollsAtDraftOnly: false,
  assistantCoachCost: ASSISTANT_COACH_COST,
  cheerleaderCost: CHEERLEADER_COST,
  apothecaryCost: APOTHECARY_COST,
  dedicatedFanCost: DEDICATED_FAN_COST,
  maxDedicatedFans: 6,
  fieldSize: 11,
  progression: "spp",
};

/**
 * Both rulesets by style. `sevens.ts` imports only the types above (as
 * `import type`), so the pairing is a type-only cycle that erases at runtime.
 */
export const RULESETS: Record<TeamStyle, Ruleset> = {
  elevens: ELEVENS,
  sevens: SEVENS,
};

/** The ruleset for a style. Unknown/legacy values fall back to eleven-a-side. */
export function rulesetFor(style: TeamStyle | null | undefined): Ruleset {
  return style === "sevens" ? SEVENS : ELEVENS;
}

/** Narrow arbitrary input (a form field, a DB column) to a known style. */
export function toTeamStyle(raw: unknown): TeamStyle {
  return raw === "sevens" ? "sevens" : "elevens";
}

/** True when two teams may face each other: only within the same style. */
export function canPlay(a: TeamStyle, b: TeamStyle): boolean {
  return a === b;
}
