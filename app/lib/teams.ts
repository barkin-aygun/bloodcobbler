/**
 * Instance-level team helpers that bridge a stored team (owner's roster) with
 * the pure rules engine. Kept small and pure (plain inputs, not DB rows) so the
 * Current Team Value calculation is unit-testable.
 */
import { getTeam } from "~/data/schema.ts";
import { teamValue, type ValuedPlayer } from "~/lib/rules/index.ts";

export type TeamMode = "league" | "tournament";

/**
 * Whether a team of the given mode may be entered into a competition of the
 * given type (BB2025): a drafted LEAGUE team can only join league competitions;
 * a matched-play TOURNAMENT team can only join tournaments. Exhibitions accept
 * either. Pure — unit-tested and reused by the add-team guard.
 */
export function canEnterCompetition(
  teamMode: TeamMode,
  competitionType: string,
): boolean {
  if (competitionType === "exhibition") return true;
  if (competitionType === "league") return teamMode === "league";
  if (competitionType === "tournament") return teamMode === "tournament";
  return false;
}

/** The team-level equipment/staff needed for a value calculation. */
export interface TeamEquipmentCounts {
  teamDefName: string;
  rerolls: number;
  assistantCoaches: number;
  cheerleaders: number;
  apothecary: boolean;
}

/**
 * Current Team Value (CTV): sum of each player's base cost + earned advancement
 * value, plus re-rolls (at this team's per-reroll cost), coaches, cheerleaders,
 * and apothecary. The per-reroll cost comes from the team definition (it is not
 * stored per instance). Unknown team names contribute 0 for re-rolls.
 */
export function computeCtv(
  team: TeamEquipmentCounts,
  players: ValuedPlayer[],
  rerollCostOverride?: number,
): number {
  const def = getTeam(team.teamDefName);
  const rerollCost = rerollCostOverride ?? def?.reroll_cost ?? 0;
  return teamValue(players, {
    rerolls: team.rerolls,
    rerollCost,
    assistantCoaches: team.assistantCoaches,
    cheerleaders: team.cheerleaders,
    apothecary: team.apothecary,
  });
}
