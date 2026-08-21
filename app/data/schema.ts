/**
 * Zod schemas + typed loaders for the canonical Blood Bowl 2025 reference data
 * vendored from the sibling `bloodygit` repo (see scripts/sync-data.ts).
 *
 * This is READ-ONLY reference data (team rosters, skills, star players). Only
 * *instances* of teams/players a coach creates live in the database; these
 * definitions are loaded from JSON at module scope.
 */
import { z } from "zod";

import advancementJson from "./bloodygit/advancement_tables.json";
import rostersJson from "./bloodygit/rosters.json";
import skillsJson from "./bloodygit/skills.json";
import starPlayersJson from "./bloodygit/star_players.json";

/** Blood Bowl skill categories and their single-letter codes used on rosters. */
export const SKILL_CATEGORY_BY_CODE = {
  G: "General",
  A: "Agility",
  S: "Strength",
  P: "Passing",
  M: "Mutation",
  D: "Devious",
} as const;
export type SkillCategoryCode = keyof typeof SKILL_CATEGORY_BY_CODE;

const SkillCodeSchema = z.enum(["G", "A", "S", "P", "M", "D"]);

/**
 * Raw stat block as it appears in the reference data. Rosters store MA/ST as
 * numbers; star players store them as strings. AG/PA/AV are "N+" target
 * strings, and PA can be null for players who cannot pass.
 */
const RawStatsSchema = z.object({
  MA: z.union([z.number(), z.string()]),
  ST: z.union([z.number(), z.string()]),
  AG: z.string(),
  PA: z.string().nullable(),
  AV: z.string(),
});

const RosterPlayerSchema = z.object({
  name: z.string(),
  position: z.string(),
  cost: z.number().int().nonnegative(),
  qty_min: z.number().int().nonnegative(),
  qty_max: z.number().int().nonnegative(),
  stats: RawStatsSchema,
  skills: z.array(z.string()).default([]),
  primary: z.array(SkillCodeSchema).default([]),
  secondary: z.array(SkillCodeSchema).default([]),
  keywords: z.array(z.string()).default([]),
});
export type RosterPlayer = z.infer<typeof RosterPlayerSchema>;

const TeamSchema = z.object({
  // Absent or null for teams that appear across multiple leagues (e.g. Orc).
  league: z.string().nullish(),
  apothecary: z.boolean(),
  reroll_cost: z.number().int().nonnegative(),
  special_rules: z.array(z.string()).default([]),
  /**
   * Total players carrying the Big Guy keyword this team may roster, when the
   * roster caps them below what the per-position `qty_max` values add up to.
   * Absent for teams with no such cap. Chaos Renegade lists four Big Guys at
   * one each but allows only three; Old World Alliance and Underworld Denizens
   * list two and allow one.
   */
  big_guy_limit: z.number().int().nonnegative().optional(),
  players: z.array(RosterPlayerSchema).min(1),
});
export type TeamDefinition = z.infer<typeof TeamSchema> & { name: string };

const RostersFileSchema = z.object({
  source: z.string().optional(),
  ruleset: z.string().optional(),
  retrieved: z.string().optional(),
  notes: z.unknown().optional(),
  teams: z.record(z.string(), TeamSchema),
});

const SkillSchema = z.object({
  category: z.string(),
  description: z.string(),
  type: z.string(),
});
const SkillsFileSchema = z.object({
  categories: z.array(z.string()),
  skills: z.record(z.string(), SkillSchema),
});

const StarPlayerSchema = z.object({
  name: z.string(),
  cost: z.number().int().nonnegative(),
  eligible_teams: z.array(z.string()).default([]),
  skills: z.array(z.string()).default([]),
  stats: RawStatsSchema,
});
export type StarPlayer = z.infer<typeof StarPlayerSchema>;
const StarPlayersFileSchema = z.object({
  star_players: z.array(StarPlayerSchema),
});

// --- Parsed singletons (throw at import time if the vendored data drifts) ---

const rostersFile = RostersFileSchema.parse(rostersJson);
const skillsFile = SkillsFileSchema.parse(skillsJson);
const starPlayersFile = StarPlayersFileSchema.parse(starPlayersJson);

/** All team definitions, name attached, sorted alphabetically. */
export const TEAMS: TeamDefinition[] = Object.entries(rostersFile.teams)
  .map(([name, team]) => ({ name, ...team }))
  .sort((a, b) => a.name.localeCompare(b.name));

const TEAMS_BY_NAME = new Map(TEAMS.map((t) => [t.name, t]));

export function getTeam(name: string): TeamDefinition | undefined {
  return TEAMS_BY_NAME.get(name);
}

export function listTeamNames(): string[] {
  return TEAMS.map((t) => t.name);
}

export const SKILLS = skillsFile.skills;
export const SKILL_CATEGORIES = skillsFile.categories;
export const STAR_PLAYERS = starPlayersFile.star_players;

// --- BB2025 advancement tables (source of truth for the rules engine) --------

const sppCostRow = z.array(z.number().int().nonnegative()).length(6);
const rangeTuple = z.array(z.number().int()).length(2);
const CharacteristicCapSchema = z.object({
  kind: z.enum(["plain", "target"]),
  direction: z.enum(["increase", "decrease"]),
  cap: z.number().int(),
  floor: z.number().int(),
});
const CasualtyEffectSchema = z.object({
  miss_games: z.number().int().nonnegative(),
  niggling: z.boolean(),
  characteristic_loss: z.boolean(),
  dead: z.boolean(),
});
const InjurySchema = z.object({
  injury_roll: z.object({
    standard: z.record(z.string(), rangeTuple),
    stunty: z.record(z.string(), rangeTuple),
  }),
  casualty_table: z.array(
    z.object({ range: rangeTuple, result: z.string() }),
  ),
  casualty_effects: z.record(z.string(), CasualtyEffectSchema),
  lasting_injury_table: z.array(
    z.object({ range: rangeTuple, characteristic: z.string() }),
  ),
});
const AdvancementTablesSchema = z.object({
  spp_awards: z.record(z.string(), z.number().int().nonnegative()),
  advancement_ranks: z.array(z.string()).length(6),
  spp_cost: z.object({
    random_primary: sppCostRow,
    chosen_primary: sppCostRow,
    random_secondary: sppCostRow,
    chosen_secondary: sppCostRow,
    characteristic: sppCostRow,
  }),
  value_increase: z.object({
    primary_skill: z.number().int(),
    secondary_skill: z.number().int(),
    elite_skill_bonus: z.number().int(),
    characteristic: z.object({
      AV: z.number().int(),
      MA: z.number().int(),
      PA: z.number().int(),
      AG: z.number().int(),
      ST: z.number().int(),
    }),
  }),
  elite_skills: z.array(z.string()),
  characteristic_caps: z.object({
    MA: CharacteristicCapSchema,
    ST: CharacteristicCapSchema,
    AG: CharacteristicCapSchema,
    PA: CharacteristicCapSchema,
    AV: CharacteristicCapSchema,
  }),
  injury: InjurySchema,
});
export type AdvancementTables = z.infer<typeof AdvancementTablesSchema>;

export const ADVANCEMENT_TABLES: AdvancementTables =
  AdvancementTablesSchema.parse(advancementJson);
