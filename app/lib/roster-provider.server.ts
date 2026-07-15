/**
 * Unified roster resolution: a team's roster definition may come from the
 * vendored reference data (getTeam) OR the admin roster CMS (custom_rosters).
 * This resolves either into the same `TeamDefinition` shape the engine + builder
 * use, so custom rosters are first-class in the team builder and on team pages.
 */
import { eq } from "drizzle-orm";

import type { Db } from "~/lib/db/index.ts";
import { getTeam, type TeamDefinition } from "~/data/schema.ts";
import { customPositions, customRosters } from "~/lib/db/schema/features.ts";

/** Split a stored code string ("G,S") into valid category codes. */
function splitCodes(v: string): ("G" | "A" | "S" | "P" | "M" | "D")[] {
  return v
    .toUpperCase()
    .split(/[\s,]+/)
    .filter((c): c is "G" | "A" | "S" | "P" | "M" | "D" => "GASPMD".includes(c) && c.length === 1);
}

/** Build a TeamDefinition from a custom roster (by name), or null. */
export async function customRosterAsTeamDef(
  db: Db,
  name: string,
): Promise<TeamDefinition | null> {
  const roster = await db.query.customRosters.findFirst({ where: eq(customRosters.name, name) });
  if (!roster) return null;
  const positions = await db.select().from(customPositions).where(eq(customPositions.rosterId, roster.id));
  return {
    name: roster.name,
    league: null,
    apothecary: roster.apothecary,
    reroll_cost: roster.rerollCost,
    special_rules: [],
    players: positions.map((p) => ({
      name: p.position,
      position: p.position,
      cost: p.cost,
      qty_min: 0,
      qty_max: p.qtyMax,
      stats: { MA: p.ma, ST: p.st, AG: p.ag, PA: p.pa, AV: p.av },
      skills: p.skills ? p.skills.split(",").map((s) => s.trim()).filter(Boolean) : [],
      primary: splitCodes(p.primary),
      secondary: splitCodes(p.secondary),
      keywords: [],
    })),
  };
}

/** Vendored team def, else a custom roster of the same name. */
export async function resolveTeamDef(
  db: Db,
  name: string,
): Promise<TeamDefinition | null> {
  return getTeam(name) ?? (await customRosterAsTeamDef(db, name));
}

/** Names of all custom rosters (for the builder dropdown). */
export async function customRosterNames(db: Db): Promise<string[]> {
  const rows = await db.select({ name: customRosters.name }).from(customRosters);
  return rows.map((r) => r.name).sort();
}
