/**
 * Player advancement — the SPP cost of each advancement, the gold-piece value
 * it adds to the player, and characteristic-improvement caps.
 *
 * Blood Bowl 2025 (Season 3), sourced from bloodbowlbase.ru/bb2025 and
 * mordorbihan.fr. The vendored 05_league_play.json describes a different
 * (cumulative-threshold + 2D6) system and is NOT used.
 */
import type { AdvancementType, Characteristic } from "./types";

/** The six advancement tiers, by the player's advancement number (1..6). */
export const ADVANCEMENT_RANKS = [
  "Experienced",
  "Veteran",
  "Emerging Star",
  "Star",
  "Superstar",
  "Legend",
] as const;

/**
 * SPP cost of an advancement, indexed by advancement number − 1 (0..5).
 * Costs rise with each advancement already taken. Advancements beyond the
 * sixth reuse the Legend (6th) cost.
 */
const SPP_COST: Record<AdvancementType, readonly number[]> = {
  random_primary: [3, 4, 6, 8, 10, 15],
  chosen_primary: [6, 8, 12, 16, 20, 30],
  random_secondary: [10, 12, 16, 20, 24, 34],
  chosen_secondary: [14, 16, 20, 24, 28, 38],
  characteristic: [14, 16, 20, 24, 28, 38],
};

/** SPP cost of a player's `advancementNumber`-th advancement (1-indexed). */
export function sppCost(
  type: AdvancementType,
  advancementNumber: number,
): number {
  if (advancementNumber < 1) {
    throw new Error(`advancement number must be >= 1, got ${advancementNumber}`);
  }
  const costs = SPP_COST[type];
  const idx = Math.min(advancementNumber, costs.length) - 1;
  return costs[idx]!;
}

/** The four Elite skills, which add extra value when gained (per skills.json). */
export const ELITE_SKILLS = ["Block", "Dodge", "Guard", "Mighty Blow"] as const;
export const ELITE_SKILL_VALUE = 10_000;

export function isEliteSkill(skill: string): boolean {
  return (ELITE_SKILLS as readonly string[]).includes(skill);
}

const SKILL_VALUE = { primary: 20_000, secondary: 40_000 } as const;

/** GP a +1 characteristic improvement adds to a player's value. */
export const CHARACTERISTIC_VALUE: Record<Characteristic, number> = {
  AV: 10_000,
  MA: 20_000,
  PA: 20_000,
  AG: 30_000,
  ST: 60_000,
};

/** GP a skill advancement adds to a player's value (Elite adds +10,000). */
export function skillValueGp(
  tier: "primary" | "secondary",
  elite: boolean,
): number {
  return SKILL_VALUE[tier] + (elite ? ELITE_SKILL_VALUE : 0);
}

/** Whether an advancement type buys a skill (vs a characteristic). */
export function isSkillType(type: AdvancementType): boolean {
  return type !== "characteristic";
}

/** Whether a skill advancement type is from primary or secondary categories. */
export function skillTierOf(type: AdvancementType): "primary" | "secondary" {
  return type === "random_primary" || type === "chosen_primary"
    ? "primary"
    : "secondary";
}

// --- Characteristic improvement caps -----------------------------------------

/**
 * Characteristic-improvement rules and caps.
 *
 * AV improves UPWARD (8+ → 9+, armour harder to break), confirmed against the
 * printed BB2025 rules — the vendored 05_league_play.json has this backwards.
 * MA/ST rise; AG/PA targets fall toward 1+.
 */
export type ImprovementDirection = "increase" | "decrease";

export interface CharacteristicRule {
  /** "N+" target stats (AG/PA/AV) vs plain integer stats (MA/ST). */
  kind: "target" | "plain";
  /** Which way the numeric value moves on an IMPROVEMENT (injury is opposite). */
  direction: ImprovementDirection;
  /** Best value reachable via improvement (the improvement cap). */
  cap: number;
  /** Worst value reachable via injury (the injury floor). */
  floor: number;
}

// Improvement moves the numeric value toward `cap`; injury moves it (the
// opposite way) toward `floor`. For AG/PA a smaller target is better, so
// improvement decreases and injury increases; AV and MA/ST are the reverse.
export const CHARACTERISTIC_RULES: Record<Characteristic, CharacteristicRule> = {
  MA: { kind: "plain", direction: "increase", cap: 9, floor: 1 },
  ST: { kind: "plain", direction: "increase", cap: 8, floor: 1 },
  AG: { kind: "target", direction: "decrease", cap: 1, floor: 6 }, // better 1+, worst 6+
  PA: { kind: "target", direction: "decrease", cap: 1, floor: 6 },
  AV: { kind: "target", direction: "increase", cap: 11, floor: 3 }, // better 11+, worst 3+
};

export function parseTarget(target: string): number {
  const n = Number.parseInt(target.replace("+", ""), 10);
  if (Number.isNaN(n)) throw new Error(`bad target stat: ${target}`);
  return n;
}

export function formatTarget(n: number): string {
  return `${n}+`;
}

export function isAtCap(stat: Characteristic, current: number): boolean {
  const rule = CHARACTERISTIC_RULES[stat];
  return rule.direction === "increase"
    ? current >= rule.cap
    : current <= rule.cap;
}

/**
 * Apply a single +1 improvement to a characteristic's current numeric value
 * (plain integer for MA/ST, the target integer for AG/PA/AV). Throws if capped.
 */
export function improveCharacteristic(
  stat: Characteristic,
  current: number,
): number {
  const rule = CHARACTERISTIC_RULES[stat];
  if (isAtCap(stat, current)) {
    throw new Error(`${stat} is already at its cap (${rule.cap})`);
  }
  return rule.direction === "increase" ? current + 1 : current - 1;
}

/** True if the characteristic is already at its injury floor (cannot get worse). */
export function isAtInjuryFloor(stat: Characteristic, current: number): boolean {
  const rule = CHARACTERISTIC_RULES[stat];
  // Injury moves opposite to improvement: toward `floor`.
  return rule.direction === "increase"
    ? current <= rule.floor
    : current >= rule.floor;
}

/**
 * Apply a single −1 characteristic reduction from a Lasting Injury. Moves the
 * numeric value the OPPOSITE way from an improvement: MA/ST fall, AG/PA targets
 * rise (harder), AV target falls (armour easier to break). Throws at the floor —
 * a player who cannot absorb the reduction must be retired (handled by caller).
 */
export function reduceCharacteristic(
  stat: Characteristic,
  current: number,
): number {
  const rule = CHARACTERISTIC_RULES[stat];
  if (isAtInjuryFloor(stat, current)) {
    throw new Error(`${stat} is already at its injury floor (${rule.floor})`);
  }
  return rule.direction === "increase" ? current - 1 : current + 1;
}

// --- Current characteristics (printed value + everything that moved it) ------

/** A characteristic as it stands now, and how it got there. */
export interface StatLine {
  stat: Characteristic;
  /** Current value, formatted as it is printed ("6" or "3+"). */
  display: string;
  /** The roster's printed value, same formatting. */
  base: string;
  /**
   * Whether the player is now BETTER or WORSE than printed. Quality, not
   * arithmetic: a lower AG target is an improvement, a lower AV target is not.
   */
  change: "improved" | "reduced" | "none";
  /** How many net steps from the printed value. */
  steps: number;
}

/**
 * A player's characteristic as it stands: the printed value, plus every
 * improvement they bought and every reduction a Lasting Injury took away.
 *
 * Improvements and reductions can cancel out, so this compares the END state
 * with the printed one rather than counting events — a player who gained +1 MA
 * and later lost it is back to printed, and should read as such.
 *
 * Clamps at the cap and the floor instead of throwing: this is used to DISPLAY
 * a roster, and a page must not fail to render because a stored player sits at
 * an extreme. Returns null when the roster has no value for the stat (a team
 * with no passing characteristic, say).
 */
export function currentStatLine(
  stat: Characteristic,
  raw: number | string | null | undefined,
  advancements: readonly { kind: string; value: string }[],
  reductions: readonly Characteristic[],
): StatLine | null {
  if (raw === null || raw === undefined || raw === "" || raw === "–") return null;
  const rule = CHARACTERISTIC_RULES[stat];
  const format = (n: number) => (rule.kind === "target" ? formatTarget(n) : String(n));

  let base: number;
  try {
    base = rule.kind === "target" ? parseTarget(String(raw)) : Number(raw);
  } catch {
    return null;
  }
  if (!Number.isFinite(base)) return null;

  let current = base;
  const gained = advancements.filter(
    (a) => a.kind === "characteristic" && a.value === stat,
  ).length;
  for (let i = 0; i < gained; i++) {
    if (isAtCap(stat, current)) break;
    current = improveCharacteristic(stat, current);
  }
  for (const r of reductions) {
    if (r !== stat) continue;
    if (isAtInjuryFloor(stat, current)) break;
    current = reduceCharacteristic(stat, current);
  }

  const better = rule.direction === "increase" ? current > base : current < base;
  const worse = rule.direction === "increase" ? current < base : current > base;
  return {
    stat,
    display: format(current),
    base: format(base),
    change: better ? "improved" : worse ? "reduced" : "none",
    steps: Math.abs(current - base),
  };
}
