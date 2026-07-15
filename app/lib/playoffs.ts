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

// --- Double-elimination losers ladder ---------------------------------------
// A full double-elim losers bracket has 2R−2 rounds (R = winners rounds). It
// alternates "minor" rounds (losers-bracket survivors play each other) and
// "major" rounds (survivors meet fresh winners-bracket dropdowns). The losers-
// bracket champion meets the winners champion in the grand final.

/** Number of losers-bracket rounds for a bracket of size `n` (n ≥ 4). */
export function totalLosersRounds(n: number): number {
  return 2 * totalRounds(n) - 2;
}

/** Games in losers-bracket round `r` (1-indexed) for size `n`. */
export function losersRoundCount(n: number, r: number): number {
  return n / 2 ** (Math.ceil(r / 2) + 1);
}

/** The losers ladder as [{ round, count }] for the whole bracket. */
export function losersLadder(n: number): { round: number; count: number }[] {
  const out: { round: number; count: number }[] = [];
  for (let r = 1; r <= totalLosersRounds(n); r++) {
    out.push({ round: r, count: losersRoundCount(n, r) });
  }
  return out;
}

/** Where a winners-bracket loser drops into the losers ladder. */
export function wbLoserDrop(
  wbRound: number,
  matchIndex: number,
): { lbRound: number; matchIndex: number; slot: "home" | "away" } {
  if (wbRound === 1) {
    const { parentIndex, slot } = parentSlot(matchIndex);
    return { lbRound: 1, matchIndex: parentIndex, slot };
  }
  // WB round r (r≥2) losers enter the "major" losers round 2r−2, away slot.
  return { lbRound: 2 * wbRound - 2, matchIndex, slot: "away" };
}

/** Advance a losers-bracket winner, or "champion" at the losers final. */
export function losersAdvance(
  lbRound: number,
  matchIndex: number,
  totalLb: number,
): "champion" | { toRound: number; matchIndex: number; slot: "home" | "away" } {
  if (lbRound >= totalLb) return "champion";
  if (lbRound % 2 === 1) {
    // Minor round → next (major) round, same count, home slot.
    return { toRound: lbRound + 1, matchIndex, slot: "home" };
  }
  // Major round → next (minor) round, half count, via parentSlot.
  const { parentIndex, slot } = parentSlot(matchIndex);
  return { toRound: lbRound + 1, matchIndex: parentIndex, slot };
}
