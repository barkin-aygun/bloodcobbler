/**
 * Rolling for a random skill advancement (pure).
 *
 * BB2025: pick one of the player's eligible skill categories, then roll two D6
 * one after the other — the first says which HALF of that category's twelve-skill
 * table you are in, the second picks the skill within that half. Our reference
 * data has exactly twelve skills in every category, so a (half, index) pair
 * addresses the table precisely.
 *
 * The league rolls this procedure TWICE and the coach takes one of the two
 * results. Rolling is the point of no return: once the dice are down the
 * advancement is being bought, and the only remaining decision is which of the
 * two skills to take.
 *
 * A roll that lands on a skill the player already has (or on the same skill as
 * the other offer) is re-rolled, and every discarded roll is kept in `rerolls` so
 * the table can see what happened rather than being handed a result from nowhere.
 *
 * Note on table order: the printed rulebook fixes an order for each category's
 * twelve skills, which our vendored data does not record — it only records
 * membership. We therefore address the table alphabetically. The set of possible
 * outcomes and their (uniform) probabilities are identical to the printed table;
 * only the mapping from a specific die pair to a specific skill differs.
 */
import { skillsInCategories } from "~/lib/skills.ts";

/** Skills per category, and therefore per printed table. */
export const TABLE_SIZE = 12;
/** The first D6 splits the table in half: 1-3 → lower, 4-6 → upper. */
export const TABLE_HALF = 6;
/** How many candidate skills the coach chooses between. */
export const OFFER_COUNT = 2;

/** A single 2D6 lookup: the dice and the skill they landed on. */
export interface SkillRoll {
  /** First D6 — chooses the half of the table. */
  d1: number;
  /** Second D6 — chooses the skill within that half. */
  d2: number;
  /** 1-based row in the twelve-skill table. */
  row: number;
  skill: string;
}

export interface RollOutcome {
  /** The two skills the coach must choose between. */
  offers: SkillRoll[];
  /** Rolls discarded because the player already had the skill (or a duplicate). */
  rerolls: (SkillRoll & { reason: "owned" | "duplicate" })[];
}

/** Injectable D6 so the ceremony is deterministic under test. */
export type Die = () => number;

/** A crypto-backed D6 — used server-side, where the roll is authoritative. */
export const cryptoD6: Die = () => {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  // Rejection-free enough: 2^32 is not divisible by 6, but the bias is ~1e-9.
  return (buf[0]! % 6) + 1;
};

/**
 * The twelve skills of a category, in the fixed order this app addresses the
 * table by. `skillsInCategories` sorts alphabetically and excludes nothing here —
 * we want the WHOLE table, because a player's owned skills are handled by
 * re-rolling, exactly as at the tabletop.
 */
export function skillTable(categoryCodes: readonly string[]): string[] {
  return skillsInCategories(categoryCodes, []);
}

/** Resolve one 2D6 lookup against a skill table. */
export function lookup(table: readonly string[], d1: number, d2: number): SkillRoll {
  const row = (d1 <= TABLE_HALF / 2 ? 0 : TABLE_HALF) + d2;
  // Tables shorter than twelve (a custom roster) wrap rather than throw.
  const skill = table[(row - 1) % table.length] ?? table[0]!;
  return { d1, d2, row, skill };
}

/**
 * Roll the two offers a coach chooses between.
 *
 * `owned` is every skill the player already has — printed and earned — so the
 * dice cannot hand them a duplicate. Guards against a pathological table (a
 * custom roster with almost everything already taken) by giving up on re-rolls
 * once the pool is exhausted.
 */
export function rollOffers(
  table: readonly string[],
  owned: readonly string[],
  die: Die,
  offerCount: number = OFFER_COUNT,
): RollOutcome {
  const ownedSet = new Set(owned);
  const available = table.filter((s) => !ownedSet.has(s));
  const offers: SkillRoll[] = [];
  const rerolls: RollOutcome["rerolls"] = [];
  const taken = new Set<string>();

  const wanted = Math.min(offerCount, available.length);
  // Bounded so an unlucky run (or a nearly-full table) can never spin forever.
  let attempts = 0;
  const maxAttempts = 200;

  while (offers.length < wanted && attempts < maxAttempts) {
    attempts++;
    const roll = lookup(table, die(), die());
    if (ownedSet.has(roll.skill)) {
      rerolls.push({ ...roll, reason: "owned" });
      continue;
    }
    if (taken.has(roll.skill)) {
      rerolls.push({ ...roll, reason: "duplicate" });
      continue;
    }
    taken.add(roll.skill);
    offers.push(roll);
  }

  // Exhausted the dice budget: fill deterministically from what is left so the
  // coach is never stuck mid-ceremony with nothing to take.
  for (const skill of available) {
    if (offers.length >= wanted) break;
    if (taken.has(skill)) continue;
    taken.add(skill);
    offers.push({ d1: 0, d2: 0, row: 0, skill });
  }

  return { offers, rerolls };
}

/** True for the advancement types whose skill is rolled rather than chosen. */
export function isRandomType(type: string): boolean {
  return type === "random_primary" || type === "random_secondary";
}

/** Which of a position's category lists a random advancement draws from. */
export function tierForType(type: string): "primary" | "secondary" {
  return type === "random_secondary" ? "secondary" : "primary";
}
