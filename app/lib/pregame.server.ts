/**
 * Pre-game economy helpers (server): compute each team's petty-cash allowance
 * (Team Value gap → underdog) and how much they've already committed to
 * inducements + star players, so the routes can debit treasury correctly.
 */
import { eq, inArray } from "drizzle-orm";

import type { Db } from "~/lib/db/index.ts";
import { players, teams, type Match, type Team } from "~/lib/db/schema.ts";
import { matchInducements, matchStarPlayers } from "~/lib/db/schema/features.ts";
import { computeCtv } from "~/lib/teams.ts";
import { pettyCash } from "~/lib/inducements.ts";

async function ctvOfTeam(db: Db, team: Team): Promise<number> {
  const ps = await db
    .select({
      baseCost: players.baseCost,
      advancements: players.advancements,
      dead: players.dead,
      departed: players.departed,
      firedAt: players.firedAt,
    })
    .from(players)
    .where(eq(players.teamId, team.id));
  return computeCtv(team, ps);
}

/** Petty-cash allowance per team for this fixture (favourite gets 0). */
export async function pregameAllowances(
  db: Db,
  match: Match,
): Promise<Record<string, number>> {
  const rows = await db
    .select()
    .from(teams)
    .where(inArray(teams.id, [match.homeTeamId, match.awayTeamId]));
  const home = rows.find((t) => t.id === match.homeTeamId);
  const away = rows.find((t) => t.id === match.awayTeamId);
  if (!home || !away) return {};
  const [homeTv, awayTv] = await Promise.all([ctvOfTeam(db, home), ctvOfTeam(db, away)]);
  const pc = pettyCash(homeTv, awayTv);
  return {
    [home.id]: pc.underdog === "home" ? pc.amount : 0,
    [away.id]: pc.underdog === "away" ? pc.amount : 0,
  };
}

/** Total already spent by a team on inducements + star players for this match. */
export async function spentByTeam(
  db: Db,
  matchId: string,
  teamId: string,
): Promise<number> {
  const [indRows, starRows] = await Promise.all([
    db.select({ cost: matchInducements.cost, qty: matchInducements.qty, teamId: matchInducements.teamId }).from(matchInducements).where(eq(matchInducements.matchId, matchId)),
    db.select({ cost: matchStarPlayers.cost, teamId: matchStarPlayers.teamId }).from(matchStarPlayers).where(eq(matchStarPlayers.matchId, matchId)),
  ]);
  const indTotal = indRows.filter((r) => r.teamId === teamId).reduce((s, r) => s + r.cost * r.qty, 0);
  const starTotal = starRows.filter((r) => r.teamId === teamId).reduce((s, r) => s + r.cost, 0);
  return indTotal + starTotal;
}
