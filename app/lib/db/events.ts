/**
 * The append-only match-event vocabulary.
 *
 * Events are the non-forgeable source of truth for a match: clients (the live
 * table companion, Phase 2) send RAW facts — a touchdown, a casualty — and the
 * server computes SPP/Team-Value from them via the rules engine. Derived stats
 * are never stored as events.
 *
 * The vocabulary is deliberately NAMESPACED (`match.*`, `player.*`, `turn.*`)
 * and VERSIONED (`EVENT_SCHEMA_VERSION`), because a future bridge to the
 * `bloodygit` match engine (Phase 4) must reduce an engine replay down to this
 * same event shape. Add new types; do not repurpose existing ones. Bump the
 * schema version when a payload's meaning changes.
 */

/** Current event-vocabulary version, written to match_events.schema_version. */
export const EVENT_SCHEMA_VERSION = 1;

export const MATCH_EVENT_TYPES = {
  // Match lifecycle
  matchStarted: "match.started",
  matchEnded: "match.ended",
  // Scoring / drive
  touchdown: "match.touchdown",
  driveEnded: "match.drive_ended",
  // Turn / clock (per-coach chess clock in the live companion)
  turnStarted: "turn.started",
  turnEnded: "turn.ended",
  // SPP-earning player actions (mirror rules-engine SppEventType)
  completion: "player.completion",
  throwTeammate: "player.throw_teammate",
  deflection: "player.deflection",
  interception: "player.interception",
  // A player who INFLICTS a casualty earns SPP (distinct from suffering one).
  casualty: "player.casualty",
  mvp: "player.mvp",
  // A player who SUFFERS a casualty — carries the D16/D6 injury dice.
  injury: "player.injury",
  // Extended (non-SPP) stat events (statEvents feature).
  catch: "player.catch",
  foul: "player.foul",
  ejection: "player.ejection",
  crowdPush: "player.crowd_push",
  // A player participated in a committed game (drives matches-played).
  appearance: "player.appearance",
  // Player development (spend-SPP advancement chosen in the post-game wizard)
  advancement: "player.advancement",
  // Blood Bowl Sevens progression. Sevens players earn no SPP, so both of these
  // belong to the GAME rather than to roster management: one player per team
  // gains a randomly-rolled skill, and skilled players risk being poached by a
  // professional team ("The Draft").
  sevensAdvancement: "player.sevens_advancement",
  sevensDraft: "player.sevens_draft",
  // Team economy
  winnings: "team.winnings",
  // Post-match confirmation flow
  resultFiled: "match.result_filed",
  resultConfirmed: "match.result_confirmed",
  resultDisputed: "match.result_disputed",
  // The applied roster/treasury deltas, stored so a committed result can be
  // exactly reversed and re-applied when a commissioner edits it.
  commitPlan: "match.commit_plan",
  // A committed result was re-opened and corrected by a commissioner/admin.
  reopened: "match.reopened",
} as const;

export type MatchEventType =
  (typeof MATCH_EVENT_TYPES)[keyof typeof MATCH_EVENT_TYPES];

/** All valid event-type strings, for validating incoming events. */
export const MATCH_EVENT_TYPE_VALUES: readonly string[] =
  Object.values(MATCH_EVENT_TYPES);

export function isMatchEventType(value: string): value is MatchEventType {
  return MATCH_EVENT_TYPE_VALUES.includes(value);
}
