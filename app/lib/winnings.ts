/**
 * Post-game winnings (pure).
 *
 * Two modes, selected by the `winningsFormula` flag at the call site:
 *  - simplified (default, legacy): winnings = D6 × 10,000.
 *  - full: winnings = (D6 + Dedicated Fans) × 10,000 — a BB2025-style formula
 *    that folds each team's Dedicated Fans (1..6) into the gate. Approximation;
 *    refine against the printed winnings table if needed.
 */
export const GOLD_PER_PIP = 10_000;

export function winningsGold(
  d6: number,
  dedicatedFans: number,
  useFormula: boolean,
): number {
  const pips = useFormula ? d6 + dedicatedFans : d6;
  return Math.max(0, pips) * GOLD_PER_PIP;
}
