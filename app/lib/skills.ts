/**
 * Which skills a player may actually take when advancing.
 *
 * A player's roster position lists PRIMARY and SECONDARY skill-category codes
 * (G/A/S/P/M/D). A skill advancement offers skills from those categories, minus
 * the ones the player already has (printed starting skills + already-bought
 * advancement skills). Chosen advancements pick any skill in the category;
 * random ones roll a skill at the table but still come from the same category —
 * so both use the same available list (only the SPP cost differs, handled by the
 * engine). Pure module — unit-tested; the wizard picker is driven by it.
 */
import {
  SKILLS,
  SKILL_CATEGORY_BY_CODE,
  type SkillCategoryCode,
} from "~/data/schema.ts";

/** Full category names for a list of single-letter codes. */
export function categoryNamesForCodes(codes: readonly string[]): Set<string> {
  const names = new Set<string>();
  for (const c of codes) {
    const name = SKILL_CATEGORY_BY_CODE[c as SkillCategoryCode];
    if (name) names.add(name);
  }
  return names;
}

/** Skill names in the given category codes, excluding `owned`, sorted. */
export function skillsInCategories(
  codes: readonly string[],
  owned: Iterable<string> = [],
): string[] {
  const names = categoryNamesForCodes(codes);
  const have = new Set(owned);
  return Object.entries(SKILLS)
    .filter(([name, s]) => names.has(s.category) && !have.has(name))
    .map(([name]) => name)
    .sort((a, b) => a.localeCompare(b));
}

export interface SkillAccess {
  /** Primary skill-category codes (cheaper to advance in). */
  primary: readonly string[];
  /** Secondary skill-category codes. */
  secondary: readonly string[];
  /** Skills the player already has (starting + bought). */
  owned: readonly string[];
}

/** Skills a player can pick for a primary/secondary skill advancement. */
export function availableSkills(
  access: SkillAccess,
  tier: "primary" | "secondary",
): string[] {
  return skillsInCategories(
    tier === "primary" ? access.primary : access.secondary,
    access.owned,
  );
}
