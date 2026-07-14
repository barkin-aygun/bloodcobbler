/**
 * The match result state machine — pure, dependency-free, so both the Drizzle
 * schema and the (pure) authorization layer can share one definition.
 *
 *   scheduled → live → reported → awaiting_confirm → committed
 *                                        ↘ disputed
 *
 * `committed` is the only state whose rosters have been mutated. A player may
 * edit their own match only while it is still UNSUBMITTED (not yet handed to the
 * opponent to confirm); after that only a commissioner or admin can touch it.
 */
export type MatchState =
  | "scheduled"
  | "live"
  | "reported"
  | "awaiting_confirm"
  | "committed"
  | "disputed";

/** Ordered list of every state (also the display order). */
export const MATCH_STATES: readonly MatchState[] = [
  "scheduled",
  "live",
  "reported",
  "awaiting_confirm",
  "committed",
  "disputed",
];

/** States before the result has been submitted for the opponent's confirmation. */
export const UNSUBMITTED_MATCH_STATES: readonly MatchState[] = [
  "scheduled",
  "live",
  "reported",
];

/** True while a coach may still edit their own match. */
export function isUnsubmitted(state: MatchState): boolean {
  return UNSUBMITTED_MATCH_STATES.includes(state);
}

/** True once the match is permanently recorded (rosters mutated). */
export function isCommitted(state: MatchState): boolean {
  return state === "committed";
}
