/**
 * Presentation + rules-engine glue for the READ-ONLY team reference data.
 *
 * The roster browser reads `TEAMS` (the 31 vendored BB2025 team definitions)
 * through here, and the team builder maps a definition into the engine's
 * `TeamDef` so `validateDraft` can score a draft. Pure — no I/O beyond the
 * module-scope JSON already loaded by app/data/schema.ts.
 */
import teamsRules from "~/data/bloodygit/rules/10_the_teams.json";
import {
  getTeam,
  TEAMS,
  type TeamDefinition,
  type RosterPlayer,
} from "~/data/schema.ts";
import type { TeamDef, PositionDef } from "~/lib/rules/index.ts";

// --- Tiers (informal community grouping, from rules/10_the_teams.json) -------

interface TierGroup {
  description?: string;
  teams: string[];
}
interface TeamTiers {
  [key: string]: TierGroup | string | undefined;
}

function buildTierMap(): Map<string, number> {
  const map = new Map<string, number>();
  const contents = (teamsRules as { contents?: { team_tiers?: TeamTiers } })
    .contents;
  const tiers = contents?.team_tiers;
  if (!tiers) return map;
  for (const [key, group] of Object.entries(tiers)) {
    const match = /^tier_(\d+)$/.exec(key);
    if (!match || typeof group !== "object" || !("teams" in group)) continue;
    const tier = Number(match[1]);
    for (const team of group.teams) map.set(team, tier);
  }
  return map;
}

const TIER_BY_TEAM = buildTierMap();

/** Informal competitive tier (1 strongest … 4 weakest), or undefined. */
export function getTeamTier(teamName: string): number | undefined {
  return TIER_BY_TEAM.get(teamName);
}

// --- View model for the roster browser --------------------------------------

export interface TeamSummary {
  name: string;
  tier: number | undefined;
  league: string | null;
  positionCount: number;
  apothecary: boolean;
  rerollCost: number;
}

export function listTeamSummaries(): TeamSummary[] {
  return TEAMS.map((t) => ({
    name: t.name,
    tier: getTeamTier(t.name),
    league: t.league ?? null,
    positionCount: t.players.length,
    apothecary: t.apothecary,
    rerollCost: t.reroll_cost,
  }));
}

/** Render a raw stat cell (numbers pass through; "N+" targets stay as-is). */
export function formatStat(value: number | string | null): string {
  if (value === null || value === undefined) return "–";
  return String(value);
}

/** A flattened position row for the team detail page. */
export interface PositionRow {
  position: string;
  name: string;
  qtyMax: number;
  qtyMin: number;
  cost: number;
  MA: string;
  ST: string;
  AG: string;
  PA: string;
  AV: string;
  skills: string[];
  primary: string[];
  secondary: string[];
}

export function positionRows(team: TeamDefinition): PositionRow[] {
  return team.players.map((p: RosterPlayer) => ({
    position: p.position,
    name: p.name,
    qtyMax: p.qty_max,
    qtyMin: p.qty_min,
    cost: p.cost,
    MA: formatStat(p.stats.MA),
    ST: formatStat(p.stats.ST),
    AG: formatStat(p.stats.AG),
    PA: formatStat(p.stats.PA),
    AV: formatStat(p.stats.AV),
    skills: p.skills,
    primary: p.primary,
    secondary: p.secondary,
  }));
}

/**
 * Look up a single position definition (stats + starting skills) for a stored
 * player, matching on either the position label or the player-type name. Used by
 * the team detail page to render each instance's base stats/skills.
 */
export function getPositionDef(
  teamDefName: string,
  positionName: string,
): RosterPlayer | undefined {
  const team = getTeam(teamDefName);
  return team?.players.find(
    (p) => p.name === positionName || p.position === positionName,
  );
}

// --- Rules-engine mapping ----------------------------------------------------

/** Adapt a reference `TeamDefinition` into the engine's `TeamDef`. */
export function toEngineTeamDef(team: TeamDefinition): TeamDef {
  const players: PositionDef[] = team.players.map((p) => ({
    position: p.position,
    name: p.name,
    cost: p.cost,
    qty_max: p.qty_max,
    keywords: p.keywords,
  }));
  return {
    name: team.name,
    apothecary: team.apothecary,
    rerollCost: team.reroll_cost,
    players,
    specialRules: team.special_rules,
    bigGuyLimit: team.big_guy_limit,
  };
}
