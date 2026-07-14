/**
 * Fixture generation — a single round-robin (every team plays every other team
 * once). Pure and deterministic so it is unit-testable and the commissioner gets
 * a predictable schedule.
 *
 * Uses the circle method to spread games into balanced rounds. Odd team counts
 * get a bye each round (that team simply has no fixture that round). Home/away is
 * alternated per round to roughly balance who hosts.
 */
export interface Fixture {
  homeTeamId: string;
  awayTeamId: string;
  round: number;
}

export function roundRobin(teamIds: string[]): Fixture[] {
  const teams = [...teamIds];
  if (teams.length < 2) return [];

  // Circle method needs an even count; a null entry is the "bye".
  const hasBye = teams.length % 2 === 1;
  const slots: (string | null)[] = hasBye ? [...teams, null] : teams;
  const n = slots.length;
  const rounds = n - 1;
  const half = n / 2;

  const fixtures: Fixture[] = [];
  // Fixed pivot at index 0; the rest rotate each round.
  let rotating = slots.slice(1);

  for (let r = 0; r < rounds; r++) {
    const arrangement = [slots[0]!, ...rotating];
    for (let i = 0; i < half; i++) {
      const a = arrangement[i]!;
      const b = arrangement[n - 1 - i]!;
      if (a === null || b === null) continue; // bye
      // Alternate home/away by round so hosting is roughly balanced.
      const [home, away] = r % 2 === 0 ? [a, b] : [b, a];
      fixtures.push({ homeTeamId: home, awayTeamId: away, round: r + 1 });
    }
    // Rotate clockwise: last becomes first of the rotating segment.
    rotating = [rotating[rotating.length - 1]!, ...rotating.slice(0, -1)];
  }

  return fixtures;
}
