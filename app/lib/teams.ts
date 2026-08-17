/**
 * Instance-level team helpers that bridge a stored team (owner's roster) with
 * the pure rules engine. Kept small and pure (plain inputs, not DB rows) so the
 * Current Team Value calculation is unit-testable.
 */
import { getTeam } from "~/data/schema.ts";
import {
  rulesetFor,
  teamValue,
  type TeamStyle,
  type ValuedPlayer,
} from "~/lib/rules/index.ts";

export type TeamMode = "league" | "tournament";

/** The team-level equipment/staff needed for a value calculation. */
export interface TeamEquipmentCounts {
  teamDefName: string;
  rerolls: number;
  assistantCoaches: number;
  cheerleaders: number;
  apothecary: boolean;
  /** Defaults to eleven-a-side when absent (matches the DB column default). */
  style?: TeamStyle;
}

/**
 * Current Team Value (CTV): sum of each player's base cost + earned advancement
 * value, plus re-rolls (at this team's per-reroll cost), coaches, cheerleaders,
 * and apothecary. The per-reroll cost comes from the team definition (it is not
 * stored per instance). Unknown team names contribute 0 for re-rolls.
 *
 * Staff prices and the re-roll multiplier come from the team's ruleset, so a
 * Sevens side is valued on what Sevens actually charged it.
 */
export function computeCtv(
  team: TeamEquipmentCounts,
  players: ValuedPlayer[],
  rerollCostOverride?: number,
): number {
  const def = getTeam(team.teamDefName);
  const rerollCost = rerollCostOverride ?? def?.reroll_cost ?? 0;
  return teamValue(
    players,
    {
      rerolls: team.rerolls,
      rerollCost,
      assistantCoaches: team.assistantCoaches,
      cheerleaders: team.cheerleaders,
      apothecary: team.apothecary,
    },
    rulesetFor(team.style),
  );
}
