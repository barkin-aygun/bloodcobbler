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

/**
 * A SPECIALIST is anyone who is not a Lineman — the players Sevens caps at
 * four. Named because the cap is easier to count towards than to reason about
 * as a double negative, and because coaches no longer see the Lineman keyword
 * on the position itself: the roster's own names are shown instead, and
 * "Skaven Clanrat" does not announce that it is the Lineman.
 */
export function isSpecialist(pos: PositionDef): boolean {
  return !isLineman(pos);
}

/**
 * How many specialists a selection adds up to. `countOf` says how many of a
 * position are being taken, so the same helper serves a draft (quantities), a
 * declared squad (rows) and a roster (players already hired).
 */
export function countSpecialists(
  positions: readonly PositionDef[],
  countOf: (pos: PositionDef) => number,
): number {
  return positions.reduce((n, p) => n + (isSpecialist(p) ? countOf(p) : 0), 0);
}

/**
 * Whether a position carries the Big Guy keyword — what a team's `bigGuyLimit`
 * counts.
 *
 * Keyword first, for the same reason as `isLineman`, and it matters more here:
 * four positions carry the keyword without being LABELLED Big Guy (the Ogre
 * Runt Punter is labelled Special but is very much a Big Guy), so counting
 * labels would let a team roster more of them than the rules allow.
 */
export function isBigGuy(pos: PositionDef): boolean {
  if (pos.keywords?.length) return pos.keywords.includes("Big Guy");
  return pos.position === "Big Guy";
}

export interface TeamDef {
  name: string;
  /** Whether this team may buy an apothecary (false for Masters of Undeath). */
  apothecary: boolean;
  rerollCost: number;
  players: PositionDef[];
  /** Team special rules (e.g. "Low Cost Linemen"), used for cap exceptions. */
  specialRules?: string[];
  /**
   * Total Big Guy-keyword players this roster allows, when that is fewer than
   * the per-position maxima add up to. Undefined = no team-level cap.
   */
  bigGuyLimit?: number;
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
  /**
   * Total Dedicated Fans the team is drafted with (min 1, max per ruleset).
   * The first fan is free; each extra costs `ruleset.dedicatedFanCost`, and
   * unlike re-rolls and staff, fans never count toward Team Value.
   */
  dedicatedFans: number;
}

export const EMPTY_EQUIPMENT: DraftEquipment = {
  rerolls: 0,
  assistantCoaches: 0,
  cheerleaders: 0,
  apothecary: false,
  dedicatedFans: 1,
};

export interface DraftValidation {
  ok: boolean;
  errors: string[];
  /** Total GP spent (players + equipment + Dedicated Fans). */
  cost: number;
  /**
   * GP spent that counts toward Team Value — the spend minus Dedicated Fans,
   * which are bought with gold but never appear on a roster.
   */
  ctv: number;
  /** GP left over (goes to treasury). */
  treasury: number;
  /** Number of players purchased. */
  playerCount: number;
}

function findPosition(team: TeamDef, key: string): PositionDef | undefined {
  return team.players.find((p) => p.position === key || p.name === key);
}

/**
 * What a team re-roll costs this team. A style may price them FLAT (Sevens:
 * 100,000 GP for every team, regardless of roster) or off the roster's
 * printed cost (eleven-a-side). The flat price is stated once, in the
 * ruleset, and every caller inherits it.
 */
export function rerollCost(team: TeamDef, ruleset: Ruleset = ELEVENS): number {
  return ruleset.rerollCost ?? team.rerollCost * ruleset.rerollCostMultiplier;
}

/**
 * GP spent on Dedicated Fans at draft: the first fan is free, each further
 * one costs the ruleset's fan price. Kept separate from `equipmentCost`
 * because fans are bought with gold but never count toward Team Value.
 */
export function dedicatedFanCost(eq: DraftEquipment, ruleset: Ruleset): number {
  return Math.max(0, eq.dedicatedFans - 1) * ruleset.dedicatedFanCost;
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
  let bigGuys = 0;

  for (const sel of selections) {
    if (sel.count <= 0) continue;
    const pos = findPosition(team, sel.positionName);
    if (!pos) {
      errors.push(`${team.name} has no player type "${sel.positionName}".`);
      continue;
    }
    if (sel.count > pos.qty_max) {
      errors.push(
        `Too many ${pos.name}: ${sel.count} requested, max ${pos.qty_max}.`,
      );
    }
    playerCost += pos.cost * sel.count;
    playerCount += sel.count;
    if (!isLineman(pos)) nonLinemen += sel.count;
    if (isBigGuy(pos)) bigGuys += sel.count;
  }

  // A team-level Big Guy cap, where the roster allows fewer of them in total
  // than the per-position maxima would. Each position stays inside its own
  // qty_max, so this is the only check that catches it.
  if (team.bigGuyLimit !== undefined && bigGuys > team.bigGuyLimit) {
    errors.push(
      `${team.name} may field at most ${team.bigGuyLimit} Big ${
        team.bigGuyLimit === 1 ? "Guy" : "Guys"
      } (has ${bigGuys}).`,
    );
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
  // Every team has at least one fan; a style caps how many it may hold.
  // The first is free, so the cap is about spending, not about the fan count.
  if (
    !Number.isInteger(equipment.dedicatedFans) ||
    equipment.dedicatedFans < 1 ||
    equipment.dedicatedFans > ruleset.maxDedicatedFans
  ) {
    errors.push(
      `A ${ruleset.label} team may have between 1 and ${ruleset.maxDedicatedFans} Dedicated Fans.`,
    );
  }

  const ctv = playerCost + equipmentCost(team, equipment, ruleset);
  return {
    ok: errors.length === 0,
    errors,
    cost: ctv + dedicatedFanCost(equipment, ruleset),
    ctv,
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
    ctv: base.ctv,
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
 * Dedicated Fans are deliberately absent — they are bought with gold but
 * never appear on a roster.
 *
 * `equipment.rerollCost` is the roster's PRINTED cost; the ruleset's flat
 * price or multiplier is applied here, so a Sevens team's re-rolls are valued
 * at what it actually had to pay for them (a flat 100,000 GP each), exactly
 * as the draft charged it.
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
  const perReroll =
    ruleset.rerollCost ?? equipment.rerollCost * ruleset.rerollCostMultiplier;
  const equip =
    equipment.rerolls * perReroll +
    equipment.assistantCoaches * ruleset.assistantCoachCost +
    equipment.cheerleaders * ruleset.cheerleaderCost +
    (equipment.apothecary ? ruleset.apothecaryCost : 0);
  return playerValue + equip;
}
