/**
 * Star Player Points — how they are earned in a game.
 *
 * Blood Bowl 2025 (Season 3) values, sourced from bloodbowlbase.ru/bb2025 and
 * mordorbihan.fr. NOTE: the vendored 05_league_play.json is inaccurate on SPP
 * (it lists a "pass that leads to a touchdown" and a D3+3 MVP); BB2025 awards a
 * flat 1 SPP per completion and a flat 4 SPP MVP. We follow the printed rules.
 */
import type { SppEvent, SppEventType } from "./types";

/** Fixed SPP awards per event. */
export const SPP_AWARDS: Record<SppEventType, number> = {
  completion: 1,
  throw_teammate: 1, // thrower and receiver each earn 1
  deflection: 1,
  interception: 2,
  casualty: 2,
  touchdown: 3,
  mvp: 4,
};

/** Total SPP contributed by a list of in-game events. */
export function sppForEvents(events: SppEvent[]): number {
  let total = 0;
  for (const ev of events) {
    total += ev.amount ?? SPP_AWARDS[ev.type];
  }
  return total;
}
