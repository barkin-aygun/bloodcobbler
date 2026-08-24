/**
 * Blood Bowl Sevens — the ruleset, and the Sevens-only progression rules.
 *
 * ┌───────────────────────────────────────────────────────────────────────────┐
 * │ PROVISIONAL. Every number here is sourced from the BB2020 Death Zone       │
 * │ Sevens rules, because NO official Sevens text exists for the edition this  │
 * │ app targets (Third Season Edition, November 2025). The Third Season Death  │
 * │ Zone is expected 2026-08-22 and is the authority that supersedes this      │
 * │ file. See docs/features/sevens.md for the full provenance and the open     │
 * │ questions to resolve against it.                                           │
 * │                                                                            │
 * │ This file is the ONLY place these numbers live. Updating it (plus its      │
 * │ tests) is the whole job of adopting the new rules — the engine, the routes │
 * │ and the database all read the ruleset rather than hard-coding it.          │
 * └───────────────────────────────────────────────────────────────────────────┘
 *
 * Provenance markers used below:
 *
 *   [TS3]      Spike issue 22 — Third Season Sevens, printed text supplied
 *              by the league (dictated 2026-08-23). CONFIRMED; supersedes
 *              [DZ] where they overlap. Advancement + draft numbers so far.
 *   [DZ]       BB2020 Death Zone, Blood Bowl Sevens. Official text, previous
 *              edition, read via the bloodbowlbase.ru mirror this project
 *              already cites for the BB2025 advancement corrections.
 *   [CONFLICT] [DZ] and a widely-circulated community pack disagree. We follow
 *              [DZ] because it is the only official text of the two; the
 *              alternative is recorded so the disagreement is visible.
 *   [DERIVED]  Not stated by any source — our reading, flagged for review.
 *
 * @see https://bloodbowlbase.ru/bb2020/death_zone/blood_bowl_sevens/
 */
import type { Ruleset } from "./ruleset";

export const SEVENS: Ruleset = {
  style: "sevens",
  label: "7s",
  name: "Blood Bowl Sevens",

  /** [TS3] "you have a budget of 600,000 gold pieces". */
  draftBudget: 600_000,

  /** [TS3] "must contain a minimum of seven (7) permanently hired players". */
  minPlayers: 7,

  /** [TS3] "can ever contain more than eleven (11) permanently hired players". */
  maxPlayers: 11,

  /** [TS3] "may include a maximum of four (4) players that are not Linemen". */
  maxNonLinemen: 4,

  /** [TS3] "Every team may purchase 0-6 team re-rolls when it is first drafted." */
  maxRerolls: 6,

  /**
   * [TS3] Re-rolls cost a FLAT 100,000 GP for every team, regardless of
   * roster — CHANGED from [DZ]'s "pay double for each team re-roll" (which
   * priced them off the roster's printed cost).
   */
  rerollCost: 100_000,
  rerollCostMultiplier: 1,

  /** [TS3] "cannot purchase additional team re-rolls at a later date". */
  rerollsAtDraftOnly: true,

  /** [CONFLICT] [DZ] 20,000 each; the community pack says staff cost as normal. */
  assistantCoachCost: 20_000,

  /** [CONFLICT] [DZ] 20,000 each; the community pack says staff cost as normal. */
  cheerleaderCost: 20_000,

  /** [CONFLICT] [DZ] 80,000; the community pack says staff cost as normal. */
  apothecaryCost: 80_000,

  /**
   * [TS3] "start with 1 Dedicated Fan"; "+1 per 20,000 GP" at draft;
   * "min 1, max 5". 11s stays 1..6 (confirmed by the league).
   */
  dedicatedFanCost: 20_000,
  maxDedicatedFans: 5,

  /** [DZ] "A team may not set up more than seven players at the start of a drive." */
  fieldSize: 7,

  /**
   * [DZ] "In Blood Bowl Sevens league play, players do not earn Star Player
   * Points for their achievements. Instead, after every game, one player on
   * your team will automatically gain a new randomly selected Primary or
   * Secondary skill."
   */
  progression: "random_skill",
};

// ---------------------------------------------------------------------------
// Sevens-only progression rules
//
// These have no eleven-a-side counterpart, so they live here rather than on the
// Ruleset record that both styles share.
// ---------------------------------------------------------------------------

/**
 * How the one post-game advancement is awarded. [DZ] gives the coach a choice
 * between two routes, and they differ in BOTH who advances and which skill
 * table is rolled:
 *
 *  1. a player of the COACH'S CHOICE gains a random PRIMARY skill; or
 *  2. a RANDOMLY SELECTED player gains a random SECONDARY skill.
 *
 * Either way the skill itself is random — "any additional Skills gained by a
 * Blood Bowl Sevens player are always randomly selected". In both routes the
 * player must have played in the game and must not have been killed in it.
 */
export type SevensAdvancementRoute = "chosen_player" | "random_player";

export const SEVENS_ADVANCEMENT: Record<
  SevensAdvancementRoute,
  { playerChoice: "coach" | "random"; skillTable: "primary" | "secondary" }
> = {
  /** [DZ] "a single player of your choice … gains a randomly selected Primary skill". */
  chosen_player: { playerChoice: "coach", skillTable: "primary" },
  /** [DZ] "a single randomly selected player … gains a randomly selected Secondary skill". */
  random_player: { playerChoice: "random", skillTable: "secondary" },
};

/** [DZ] Exactly one player advances per game, whichever route is taken. */
export const SEVENS_ADVANCEMENTS_PER_GAME = 1;

/**
 * "The Draft" — Sevens' answer to runaway teams. [DZ]: during the post-game
 * sequence, roll a D6 for every player that has gained one or more additional
 * skills. "If the roll is equal to or lower than the number of additional
 * Skills the player has gained … the player receives an offer from a
 * professional team and immediately quits."
 *
 * So a player with 1 extra skill leaves on a 1 (1-in-6); with 3, on a 1-3.
 * A player with 6+ extra skills cannot survive a D6 at all — which is the
 * mechanism's point, not a bug in it.
 */
export const SEVENS_DRAFT = {
  /** Roll one D6 per skilled player. */
  die: 6,
  /**
   * [CONFLICT] [DZ] states only that the player quits — no compensation. A
   * community pack pays the coach gold equal to the value the player's skills
   * added. We follow [DZ] and pay nothing; flip this when the Third Season
   * text settles it.
   */
  compensatesSkillValue: false,
} as const;

/**
 * Whether a player is exposed to The Draft: [DZ] rolls "for every player on
 * your team that has gained one or more additional Skills". Advancements that
 * are not skills (characteristic increases) are not "Skills", so they do not
 * count. [DERIVED] — [DZ] does not address characteristic increases, which the
 * simple Sevens progression never awards anyway; it matters only for a squad
 * registered into a Sevens league already carrying them.
 */
export function draftExposure(skillsGained: number): {
  exposed: boolean;
  /** D6 results on which the player is poached (1..threshold). */
  threshold: number;
} {
  return { exposed: skillsGained > 0, threshold: Math.min(skillsGained, 6) };
}
