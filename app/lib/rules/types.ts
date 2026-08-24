/**
 * Domain types for the Blood Bowl 2025 rules engine.
 *
 * A "definition" (from app/data) is the printed template for a team/position.
 * An "instance" is a concrete player/team a coach owns, which accrues SPP,
 * advancements, and injuries over a career. Instances are what the database
 * persists; definitions stay in the vendored reference data.
 */

/**
 * SPP-earning events in a game (values in spp.ts). BB2025 (Season 3) values,
 * sourced from bloodbowlbase.ru/bb2025 + mordorbihan.fr — the vendored
 * 05_league_play.json is inaccurate on SPP/advancement and is NOT used here.
 */
export type SppEventType =
  | "touchdown"
  | "completion"
  | "throw_teammate"
  | "deflection"
  | "interception"
  | "casualty"
  | "mvp";

export interface SppEvent {
  type: SppEventType;
  /** Optional override (e.g. a league house-ruling MVP back to D3+3). */
  amount?: number;
}

/**
 * How a player chose to spend SPP on an advancement. Random skills cost less
 * SPP than chosen ones; primary skills cost less than secondary.
 */
export type AdvancementType =
  | "random_primary"
  | "chosen_primary"
  | "random_secondary"
  | "chosen_secondary"
  | "characteristic";

export type Characteristic = "MA" | "ST" | "AG" | "PA" | "AV";

/** A recorded advancement on a player instance. */
export interface Advancement {
  /** This player's Nth advancement (1-indexed) — sets the SPP cost tier. */
  index: number;
  /** How the SPP was spent. */
  type: AdvancementType;
  /** What was gained. */
  kind: "skill" | "characteristic";
  /** Skill name (kind="skill") or characteristic (kind="characteristic"). */
  value: string;
  /** SPP spent to acquire this advancement. */
  sppCost: number;
  /**
   * GP added to Team Value by this advancement. Set from the Value Increase
   * table when applied (see advancement.ts). Kept on the record so Team Value
   * is a pure sum and never re-derived.
   */
  valueGp: number;
}

/** A concrete player on a coach's roster. */
export interface PlayerInstance {
  id: string;
  /** Team definition this player's position belongs to (e.g. "Orc"). */
  teamName: string;
  /** Position name within that team's roster (e.g. "Blitzer"). */
  positionName: string;
  /** Cost from the roster definition at time of hire. */
  baseCost: number;
  /** Career SPP total (never decreases; advancements do not subtract it). */
  spp: number;
  advancements: Advancement[];
  /**
   * Lasting Injuries suffered, one entry per −1 characteristic reduction (apply
   * with reduceCharacteristic). Listing them avoids signed deltas whose meaning
   * flips per stat (a −1 AG raises its target; a −1 AV lowers it).
   */
  characteristicReductions: Characteristic[];
  /** Count of niggling injuries accrued (+1 to future injury rolls each). */
  niggling: number;
  /** True while the player must sit out (badly/seriously hurt). */
  missingGames: number;
  dead: boolean;
}

/** Team-level equipment/staff that contributes to Team Value. */
export interface TeamEquipment {
  rerolls: number;
  /** Per-reroll cost for this team (from the roster definition). */
  rerollCost: number;
  assistantCoaches: number;
  cheerleaders: number;
  apothecary: boolean;
}

export const ASSISTANT_COACH_COST = 10_000;
export const CHEERLEADER_COST = 10_000;
export const APOTHECARY_COST = 50_000;
/** GP per additional Dedicated Fan bought at draft (the first fan is free). */
export const DEDICATED_FAN_COST = 20_000;
export const STARTING_BUDGET = 1_000_000;
export const MIN_PLAYERS = 11;
export const MAX_PLAYERS = 16;
