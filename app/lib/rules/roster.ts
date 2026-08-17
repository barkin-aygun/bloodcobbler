/**
 * Roster legality (draft-a-team) and Team Value.
 * Source: app/data/bloodygit/rules/04_drafting_a_team.json.
 *
 * The engine stays decoupled from the data layer: callers pass in a plain
 * TeamDef derived from the reference data, so these functions remain pure and
 * unit-testable without loading JSON.
 */
import { ELEVENS, type Ruleset } from "./ruleset";

export interface PositionDef {
  /** Position label, e.g. "Blitzer". */
  position: string;
  /** Player-type name, e.g. "Black Orc Blitzer". */
  name: string;
  cost: number;
  qty_max: number;
  /** Roster keywords, e.g. ["Human", "Lineman"]. Drives the Sevens cap. */
  keywords?: string[];
}

/**
 * Whether a position counts as a Lineman — the distinction Blood Bowl Sevens
 * caps on ("a maximum of four (4) players that are not Linemen").
 *
 * The keyword is authoritative. The position-label fallback exists because the
 * vendored roster data carries no keywords at all for one team (Slann), whose
 * positions are nonetheless labelled Lineman/Catcher/Blitzer/Big Guy; without
 * the fallback every Slann player would count against the cap and the team
 * would be undraftable at Sevens. Tracked in docs/features/sevens.md as an
 * upstream data gap to push back to bloodygit.
 */
export function isLineman(pos: PositionDef): boolean {
  if (pos.keywords?.length) return pos.keywords.includes("Lineman");
  return pos.position === "Lineman";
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

/**
 * What a team re-roll costs this team. Sevens sides are amateurs and "must pay
 * double for each team re-roll" — applied here, from the ruleset, so the
 * doubling is stated once and every caller inherits it.
 */
export function rerollCost(team: TeamDef, ruleset: Ruleset = ELEVENS): number {
  return team.rerollCost * ruleset.rerollCostMultiplier;
}

function equipmentCost(
  team: TeamDef,
  eq: DraftEquipment,
  ruleset: Ruleset,
): number {
  return (
    eq.rerolls * rerollCost(team, ruleset) +
    eq.assistantCoaches * ruleset.assistantCoachCost +
    eq.cheerleaders * ruleset.cheerleaderCost +
    (eq.apothecary ? ruleset.apothecaryCost : 0)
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
  ruleset: Ruleset = ELEVENS,
): Omit<DraftValidation, "treasury"> {
  const errors: string[] = [];
  let playerCost = 0;
  let playerCount = 0;
  let nonLinemen = 0;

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
    if (!isLineman(pos)) nonLinemen += sel.count;
  }

  if (playerCount < ruleset.minPlayers) {
    errors.push(
      `A ${ruleset.label} team needs at least ${ruleset.minPlayers} players (has ${playerCount}).`,
    );
  }
  // "Low Cost Linemen" lets an eleven-a-side side exceed the usual roster cap.
  // It does not apply at Sevens, where no team "can ever contain more than
  // eleven (11) permanently hired players" — an absolute ceiling.
  const allowsExtraLinemen =
    ruleset.style === "elevens" &&
    team.specialRules?.includes("Low Cost Linemen");
  if (playerCount > ruleset.maxPlayers && !allowsExtraLinemen) {
    errors.push(
      `A ${ruleset.label} team may roster at most ${ruleset.maxPlayers} players (has ${playerCount}).`,
    );
  }

  // Sevens sides are amateurs: at most four specialists, everyone else a Lineman.
  if (ruleset.maxNonLinemen !== null && nonLinemen > ruleset.maxNonLinemen) {
    errors.push(
      `A ${ruleset.label} team may include at most ${ruleset.maxNonLinemen} players who are not Linemen (has ${nonLinemen}).`,
    );
  }

  if (equipment.rerolls > ruleset.maxRerolls) {
    errors.push(
      `A ${ruleset.label} team may buy at most ${ruleset.maxRerolls} re-rolls.`,
    );
  }
  if (equipment.apothecary && !team.apothecary) {
    errors.push(`${team.name} cannot take an apothecary.`);
  }

  return {
    ok: errors.length === 0,
    errors,
    cost: playerCost + equipmentCost(team, equipment, ruleset),
    playerCount,
  };
}

/**
 * Validate a fresh team draft: roster legality plus the style's starting budget
 * (1M at eleven-a-side, 600k at Sevens). Re-roll costs here are the base
 * (creation-time) cost; purchases made AFTER team creation cost double and are
 * handled by the between-games flow — except at Sevens, where a team "cannot
 * purchase additional team re-rolls at a later date" at all.
 */
export function validateDraft(
  team: TeamDef,
  selections: DraftSelection[],
  equipment: DraftEquipment = EMPTY_EQUIPMENT,
  ruleset: Ruleset = ELEVENS,
  budget: number = ruleset.draftBudget,
): DraftValidation {
  const base = validateRoster(team, selections, equipment, ruleset);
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

/**
 * Current Team Value: sum of current player values plus team equipment.
 *
 * `equipment.rerollCost` is the roster's PRINTED cost; the ruleset's multiplier
 * is applied here, so a Sevens team's re-rolls are valued at what it actually
 * had to pay for them (double), exactly as the draft charged it.
 */
export function teamValue(
  players: ValuedPlayer[],
  equipment: ValuedEquipment,
  ruleset: Ruleset = ELEVENS,
): number {
  const playerValue = players.reduce((sum, p) => {
    const advValue = p.advancements.reduce((s, a) => s + a.valueGp, 0);
    return sum + p.baseCost + advValue;
  }, 0);
  const equip =
    equipment.rerolls * equipment.rerollCost * ruleset.rerollCostMultiplier +
    equipment.assistantCoaches * ruleset.assistantCoachCost +
    equipment.cheerleaders * ruleset.cheerleaderCost +
    (equipment.apothecary ? ruleset.apothecaryCost : 0);
  return playerValue + equip;
}
