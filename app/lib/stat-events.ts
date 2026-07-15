/**
 * Extended stat events + matches-played participation (pure).
 *
 * SPP events are already logged by the post-game report. This adds non-SPP stat
 * events (catches, fouls, ejections, crowd pushes; deflections are already an SPP
 * event) reserved in the event vocabulary, and the rule for who counts as having
 * PLAYED a committed game (drives matches-played per player).
 */
export const STAT_EVENT_TYPES = ["catch", "foul", "ejection", "crowd_push"] as const;
export type StatEventType = (typeof STAT_EVENT_TYPES)[number];

export interface PlayableRef {
  dead: boolean;
  missingGames: number;
}

/** A player participated (counts toward matches-played) if alive and available. */
export function playedInGame(p: PlayableRef): boolean {
  return !p.dead && p.missingGames === 0;
}
