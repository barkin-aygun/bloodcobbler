/**
 * Between-games roster management (pure): hiring costs + limits, and the
 * double-cost rule for re-rolls bought after team creation.
 *
 * Firing gives no refund. Re-rolls bought after creation cost DOUBLE the team's
 * base re-roll cost (BB2025). Staff costs come from the rules engine constants.
 */
import {
  APOTHECARY_COST,
  ASSISTANT_COACH_COST,
  CHEERLEADER_COST,
  MAX_PLAYERS,
} from "~/lib/rules/index.ts";

export const STAFF_COSTS = {
  assistantCoach: ASSISTANT_COACH_COST,
  cheerleader: CHEERLEADER_COST,
  apothecary: APOTHECARY_COST,
} as const;

export const MAX_REROLLS = 8;

/** Re-rolls bought AFTER team creation cost double the base re-roll cost. */
export function rerollPurchaseCost(baseRerollCost: number): number {
  return baseRerollCost * 2;
}

export interface PositionLike {
  position: string;
  name: string;
  cost: number;
  qty_max: number;
}

export interface HireCheck {
  ok: boolean;
  error?: string;
  cost?: number;
}

/**
 * Can this team hire another `positionName`? Checks the position quantity cap,
 * the 16-player roster cap, and available treasury.
 */
export function canHire(
  positions: PositionLike[],
  currentByPosition: Record<string, number>,
  totalPlayers: number,
  treasury: number,
  positionName: string,
): HireCheck {
  const pos = positions.find(
    (p) => p.name === positionName || p.position === positionName,
  );
  if (!pos) return { ok: false, error: "Unknown position." };
  const have = currentByPosition[pos.name] ?? 0;
  if (have >= pos.qty_max) {
    return { ok: false, error: `Max ${pos.qty_max} ${pos.position}.`, cost: pos.cost };
  }
  if (totalPlayers >= MAX_PLAYERS) {
    return { ok: false, error: `Roster is full (${MAX_PLAYERS}).`, cost: pos.cost };
  }
  if (treasury < pos.cost) {
    return { ok: false, error: "Not enough treasury.", cost: pos.cost };
  }
  return { ok: true, cost: pos.cost };
}
