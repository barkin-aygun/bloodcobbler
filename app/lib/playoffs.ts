/**
 * Single-elimination bracket math (pure).
 *
 * `seedOrder(n)` gives the standard bracket seeding for a power-of-two field
 * (e.g. n=8 → 1,8,4,5,2,7,3,6) so that top seeds meet lowest seeds and can only
 * meet other top seeds late. `firstRoundPairs` yields the round-1 matchups by
 * seed. `parentSlot` maps a game to the next-round game its winner advances to.
 */
export function isPowerOfTwo(n: number): boolean {
  return n >= 2 && (n & (n - 1)) === 0;
}

export function totalRounds(n: number): number {
  return Math.log2(n);
}

/** Standard seed order for a bracket of `n` seeds (n a power of two). */
export function seedOrder(n: number): number[] {
  if (!isPowerOfTwo(n)) throw new Error(`bracket size must be a power of two: ${n}`);
  let seeds = [1, 2];
  const rounds = totalRounds(n);
  for (let r = 1; r < rounds; r++) {
    const sum = seeds.length * 2 + 1;
    const next: number[] = [];
    for (const s of seeds) {
      next.push(s);
      next.push(sum - s);
    }
    seeds = next;
  }
  return seeds;
}

/** Round-1 matchups as [highSeed, lowSeed] pairs (1-indexed seeds). */
export function firstRoundPairs(n: number): [number, number][] {
  const order = seedOrder(n);
  const pairs: [number, number][] = [];
  for (let i = 0; i < order.length; i += 2) {
    pairs.push([order[i]!, order[i + 1]!]);
  }
  return pairs;
}

/**
 * The next-round game a winner advances to: parent match index and which slot
 * (home/away). Adjacent games (0,1)→parent 0, (2,3)→parent 1, …; even→home.
 */
export function parentSlot(matchIndex: number): { parentIndex: number; slot: "home" | "away" } {
  return {
    parentIndex: Math.floor(matchIndex / 2),
    slot: matchIndex % 2 === 0 ? "home" : "away",
  };
}
