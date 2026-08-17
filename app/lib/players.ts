/**
 * How a player is identified in the UI (pure).
 *
 * A Blood Bowl player is known by their shirt number as much as their name —
 * on a team sheet, in a report, and when a coach is calling out who scored. So
 * anywhere a name appears the number goes with it, and both degrade gracefully:
 * an unnamed player falls back to their position, and a player with no number
 * yet (rostered before numbering existed) simply shows the name.
 */

/** Squad numbers run 1..16, matching the maximum roster size. */
export const MAX_SHIRT_NUMBER = 16;

/**
 * `number` is deliberately REQUIRED (though nullable): making it optional let a
 * query that forgot to select the column compile fine and silently drop the
 * shirt from the UI. Callers must select it, or pass null on purpose.
 */
export interface NamedPlayer {
  name?: string | null;
  number: number | null;
  positionName: string;
}

/** What to call a player when there is no given name: their position. */
export function playerName(p: {
  name?: string | null;
  positionName: string;
}): string {
  const given = p.name?.trim();
  return given && given.length > 0 ? given : p.positionName;
}

/**
 * The full display label — `"#7 Grimgutz"`, or just `"Grimgutz"` when the
 * player has no number. Use this everywhere a player is named.
 */
export function playerLabel(p: NamedPlayer): string {
  const name = playerName(p);
  return p.number === null || p.number === undefined
    ? name
    : `#${p.number} ${name}`;
}

/**
 * The lowest unused shirt number for a roster, so hiring into a gap left by a
 * fired or dead player reuses their number rather than climbing forever.
 * Falls back past MAX_SHIRT_NUMBER only if a squad somehow exceeds it.
 */
export function nextPlayerNumber(taken: readonly (number | null | undefined)[]): number {
  const used = new Set(taken.filter((n): n is number => typeof n === "number"));
  let n = 1;
  while (used.has(n)) n++;
  return n;
}

/** Shirts 1..count, for a freshly-drafted squad that has chosen none yet. */
export function sequentialNumbers(count: number): number[] {
  return Array.from({ length: Math.max(0, count) }, (_, i) => i + 1);
}

/** Shirt numbers used more than once in a squad, in ascending order. */
export function duplicateNumbers(
  numbers: readonly (number | null | undefined)[],
): number[] {
  const seen = new Set<number>();
  const dupes = new Set<number>();
  for (const n of numbers) {
    if (typeof n !== "number") continue;
    if (seen.has(n)) dupes.add(n);
    seen.add(n);
  }
  return [...dupes].sort((a, b) => a - b);
}
