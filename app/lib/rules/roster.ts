/**
 * Roster legality (draft-a-team) and Team Value.
 * Source: app/data/bloodygit/rules/04_drafting_a_team.json.
 *
 * The engine stays decoupled from the data layer: callers pass in a plain
 * TeamDef derived from the reference data, so these functions remain pure and
 * unit-testable without loading JSON.
 */
import {
  APOTHECARY_COST,
  ASSISTANT_COACH_COST,
  CHEERLEADER_COST,
  MAX_PLAYERS,
  MIN_PLAYERS,
  STARTING_BUDGET,
} from "./types";

export interface PositionDef {
  /** Position label, e.g. "Blitzer". */
  position: string;
  /** Player-type name, e.g. "Black Orc Blitzer". */
  name: string;
  cost: number;
  qty_max: number;
}

export interface TeamDef {
  name: string;
  /** Whether this team may buy an apothecary (false for Masters of Undeath). */
  apothecary: boolean;
  rerollCost: number;
  players: PositionDef[];
  /** Team special rules (e.g. "Low Cost Linemen"), used for cap exceptions. */
  specialRules?: string[];
}

export interface DraftSelection {
  /** Matches a position's `position` or `name`. */
  positionName: string;
  count: number;
}

export interface DraftEquipment {
  rerolls: number;
  assistantCoaches: number;
  cheerleaders: number;
  apothecary: boolean;
}

export const EMPTY_EQUIPMENT: DraftEquipment = {
  rerolls: 0,
  assistantCoaches: 0,
  cheerleaders: 0,
  apothecary: false,
};

const MAX_REROLLS = 8;

export interface DraftValidation {
  ok: boolean;
  errors: string[];
  /** Total GP spent. */
  cost: number;
  /** GP left over (goes to treasury). */
  treasury: number;
  /** Number of players purchased. */
  playerCount: number;
}

function findPosition(team: TeamDef, key: string): PositionDef | undefined {
  return team.players.find((p) => p.position === key || p.name === key);
}

function equipmentCost(team: TeamDef, eq: DraftEquipment): number {
  return (
    eq.rerolls * team.rerollCost +
    eq.assistantCoaches * ASSISTANT_COACH_COST +
    eq.cheerleaders * CHEERLEADER_COST +
    (eq.apothecary ? APOTHECARY_COST : 0)
  );
}

/**
 * Roster legality with NO budget: squad size, per-position maxima, re-roll cap
 * and apothecary eligibility. These constraints hold for any team however it
 * came to exist — a fresh 1M draft or a veteran squad registered mid-career —
 * so they are separated from the budget check that only a draft has.
 */
export function validateRoster(
  team: TeamDef,
  selections: DraftSelection[],
  equipment: DraftEquipment = EMPTY_EQUIPMENT,
): Omit<DraftValidation, "treasury"> {
  const errors: string[] = [];
  let playerCost = 0;
  let playerCount = 0;

  for (const sel of selections) {
    if (sel.count <= 0) continue;
    const pos = findPosition(team, sel.positionName);
    if (!pos) {
      errors.push(`${team.name} has no player type "${sel.positionName}".`);
      continue;
    }
    if (sel.count > pos.qty_max) {
      errors.push(
        `Too many ${pos.position}: ${sel.count} requested, max ${pos.qty_max}.`,
      );
    }
    playerCost += pos.cost * sel.count;
    playerCount += sel.count;
  }

  if (playerCount < MIN_PLAYERS) {
    errors.push(`A team needs at least ${MIN_PLAYERS} players (has ${playerCount}).`);
  }
  const allowsExtraLinemen = team.specialRules?.includes("Low Cost Linemen");
  if (playerCount > MAX_PLAYERS && !allowsExtraLinemen) {
    errors.push(`A team may roster at most ${MAX_PLAYERS} players (has ${playerCount}).`);
  }

  if (equipment.rerolls > MAX_REROLLS) {
    errors.push(`A team may buy at most ${MAX_REROLLS} re-rolls.`);
  }
  if (equipment.apothecary && !team.apothecary) {
    errors.push(`${team.name} cannot take an apothecary.`);
  }

  return {
    ok: errors.length === 0,
    errors,
    cost: playerCost + equipmentCost(team, equipment),
    playerCount,
  };
}

/**
 * Validate a fresh team draft: roster legality plus the 1M starting budget.
 * Re-roll costs here are the base (creation-time) cost; purchases made AFTER
 * team creation cost double and are handled by the between-games flow.
 */
export function validateDraft(
  team: TeamDef,
  selections: DraftSelection[],
  equipment: DraftEquipment = EMPTY_EQUIPMENT,
  budget: number = STARTING_BUDGET,
): DraftValidation {
  const base = validateRoster(team, selections, equipment);
  const errors = [...base.errors];
  if (base.cost > budget) {
    errors.push(`Over budget by ${(base.cost - budget).toLocaleString()} GP.`);
  }

  return {
    ok: errors.length === 0,
    errors,
    cost: base.cost,
    treasury: Math.max(0, budget - base.cost),
    playerCount: base.playerCount,
  };
}

/** A player as it contributes to Team Value: base cost + earned advancements. */
export interface ValuedPlayer {
  baseCost: number;
  advancements: { valueGp: number }[];
}

export interface ValuedEquipment {
  rerolls: number;
  rerollCost: number;
  assistantCoaches: number;
  cheerleaders: number;
  apothecary: boolean;
}

/** Current Team Value: sum of current player values plus team equipment. */
export function teamValue(
  players: ValuedPlayer[],
  equipment: ValuedEquipment,
): number {
  const playerValue = players.reduce((sum, p) => {
    const advValue = p.advancements.reduce((s, a) => s + a.valueGp, 0);
    return sum + p.baseCost + advValue;
  }, 0);
  const equip =
    equipment.rerolls * equipment.rerollCost +
    equipment.assistantCoaches * ASSISTANT_COACH_COST +
    equipment.cheerleaders * CHEERLEADER_COST +
    (equipment.apothecary ? APOTHECARY_COST : 0);
  return playerValue + equip;
}
