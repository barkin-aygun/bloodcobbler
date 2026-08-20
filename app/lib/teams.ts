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
 * A player as Team Value sees them: what they are worth, and whether they are
 * still on the team at all.
 *
 * `dead`, `departed` and `firedAt` are REQUIRED rather than optional on
 * purpose. Every caller reads the players table, and making the compiler demand
 * all three is what stops a new CTV call site from quietly valuing a graveyard.
 */
export interface CtvPlayer extends ValuedPlayer {
  /** Killed. Their record is kept for ever; their cost is not. */
  dead: boolean;
  /** Poached out of the roster by Blood Bowl Sevens' "The Draft". */
  departed: boolean;
  /** When their coach fired them; null while they are still on the roster. */
  firedAt: Date | null;
}

/**
 * Whether a player still contributes to Team Value.
 *
 * A dead player has left the pitch permanently, a poached one has signed
 * elsewhere, and a fired one was let go; none can be fielded, so none is part
 * of what the team is worth. They stay in the database because their history
 * does not stop being true — a dead player is bound for the graveyard, not for
 * deletion, and a fired one is bound for neither.
 */
export function countsTowardValue(p: CtvPlayer): boolean {
  return !p.dead && !p.departed && p.firedAt === null;
}

/**
 * Current Team Value (CTV): sum of each LIVING, still-rostered player's base
 * cost + earned advancement value, plus re-rolls (at this team's per-reroll
 * cost), coaches, cheerleaders, and apothecary. The per-reroll cost comes from
 * the team definition (it is not stored per instance). Unknown team names
 * contribute 0 for re-rolls.
 *
 * Staff prices and the re-roll multiplier come from the team's ruleset, so a
 * Sevens side is valued on what Sevens actually charged it.
 */
export function computeCtv(
  team: TeamEquipmentCounts,
  players: CtvPlayer[],
  rerollCostOverride?: number,
): number {
  const def = getTeam(team.teamDefName);
  const rerollCost = rerollCostOverride ?? def?.reroll_cost ?? 0;
  return teamValue(
    players.filter(countsTowardValue),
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
