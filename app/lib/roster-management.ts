/**
 * Between-games roster management (pure): hiring costs + limits, and the
 * double-cost rule for re-rolls bought after team creation.
 *
 * Firing gives no refund. Re-rolls bought after creation cost DOUBLE the team's
 * base re-roll cost (BB2025) — and a Sevens team may not buy them at all after
 * the draft. Staff costs and roster caps come from the team's ruleset, so the
 * same screen enforces the right numbers for either style.
 */
import {
  ELEVENS,
  isBigGuy,
  isLineman,
  type PositionDef,
  type Ruleset,
} from "~/lib/rules/index.ts";

/** Staff prices for a ruleset (Sevens charges more; see rules/sevens.ts). */
export function staffCostsFor(ruleset: Ruleset = ELEVENS) {
  return {
    assistantCoach: ruleset.assistantCoachCost,
    cheerleader: ruleset.cheerleaderCost,
    apothecary: ruleset.apothecaryCost,
  } as const;
}

/** Eleven-a-side staff prices — the default. */
export const STAFF_COSTS = staffCostsFor(ELEVENS);

/** Eleven-a-side re-roll cap — the default. */
export const MAX_REROLLS = ELEVENS.maxRerolls;

/**
 * What a re-roll costs to buy AFTER team creation: double the base cost.
 * Returns null when the ruleset forbids buying re-rolls post-draft at all,
 * which is the Sevens case ("cannot purchase additional team re-rolls at a
 * later date") — a price of "double" would wrongly imply it were purchasable.
 */
export function rerollPurchaseCost(
  baseRerollCost: number,
  ruleset: Ruleset = ELEVENS,
): number | null {
  if (ruleset.rerollsAtDraftOnly) return null;
  return baseRerollCost * 2;
}

export type PositionLike = PositionDef;

export interface HireCheck {
  ok: boolean;
  error?: string;
  cost?: number;
}

/**
 * Can this team hire another `positionName`? Checks the position quantity cap,
 * the roster cap, the Sevens non-Lineman cap, and available treasury.
 *
 * The non-Lineman cap has to be enforced here and not only at the draft: a
 * Sevens team that drafts four specialists and later fires one must not be able
 * to re-hire past four, and one that starts all-Lineman must not accumulate
 * specialists a game at a time.
 */
export function canHire(
  positions: PositionLike[],
  currentByPosition: Record<string, number>,
  totalPlayers: number,
  treasury: number,
  positionName: string,
  ruleset: Ruleset = ELEVENS,
  bigGuyLimit?: number,
): HireCheck {
  const pos = positions.find(
    (p) => p.name === positionName || p.position === positionName,
  );
  if (!pos) return { ok: false, error: "Unknown position." };
  const have = currentByPosition[pos.name] ?? 0;
  if (have >= pos.qty_max) {
    return { ok: false, error: `Max ${pos.qty_max} ${pos.name}.`, cost: pos.cost };
  }
  if (totalPlayers >= ruleset.maxPlayers) {
    return {
      ok: false,
      error: `Roster is full (${ruleset.maxPlayers}).`,
      cost: pos.cost,
    };
  }
  if (ruleset.maxNonLinemen !== null && !isLineman(pos)) {
    const nonLinemen = positions
      .filter((p) => !isLineman(p))
      .reduce((sum, p) => sum + (currentByPosition[p.name] ?? 0), 0);
    if (nonLinemen >= ruleset.maxNonLinemen) {
      return {
        ok: false,
        error: `Max ${ruleset.maxNonLinemen} players who are not Linemen.`,
        cost: pos.cost,
      };
    }
  }
  // The team-level Big Guy cap, enforced here for the same reason the
  // non-Lineman cap is: a roster that drafts up to its limit, fires one and
  // re-hires must not end up past it, and one that drafts none must not
  // accumulate them a game at a time.
  if (bigGuyLimit !== undefined && isBigGuy(pos)) {
    const bigGuys = positions
      .filter((p) => isBigGuy(p))
      .reduce((sum, p) => sum + (currentByPosition[p.name] ?? 0), 0);
    if (bigGuys >= bigGuyLimit) {
      return {
        ok: false,
        error: `Max ${bigGuyLimit} Big ${bigGuyLimit === 1 ? "Guy" : "Guys"}.`,
        cost: pos.cost,
      };
    }
  }
  if (treasury < pos.cost) {
    return { ok: false, error: "Not enough treasury.", cost: pos.cost };
  }
  return { ok: true, cost: pos.cost };
}
