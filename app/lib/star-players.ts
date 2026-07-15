/**
 * Star Players hireable as inducements (pure).
 *
 * Star Players have fixed hire costs and are aligned to specific team
 * definitions via `eligible_teams` (empty ⇒ any team). Data: STAR_PLAYERS from
 * app/data/schema.ts (star_players.json).
 */
import { STAR_PLAYERS, type StarPlayer } from "~/data/schema.ts";

export interface StarChoice {
  name: string;
  cost: number;
  skills: string[];
}

/** Star Players a given team definition may hire, cheapest first. */
export function eligibleStars(teamDefName: string): StarChoice[] {
  return STAR_PLAYERS.filter(
    (s: StarPlayer) =>
      s.eligible_teams.length === 0 || s.eligible_teams.includes(teamDefName),
  )
    .map((s) => ({ name: s.name, cost: s.cost, skills: s.skills }))
    .sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name));
}

export function isStarEligible(teamDefName: string, name: string): StarChoice | undefined {
  return eligibleStars(teamDefName).find((s) => s.name === name);
}
