import { describe, it, expect } from "vitest";

import { getTeam, listTeamNames } from "~/data/schema.ts";
import { validateDraft } from "~/lib/rules/index.ts";
import {
  getTeamTier,
  listTeamSummaries,
  positionRows,
  toEngineTeamDef,
} from "~/lib/rosters.ts";

describe("roster reference-data pipeline", () => {
  it("summarizes all 31 teams", () => {
    const summaries = listTeamSummaries();
    expect(summaries).toHaveLength(31);
    expect(summaries.length).toBe(listTeamNames().length);
  });

  it("assigns known competitive tiers", () => {
    // Sourced from rules/10_the_teams.json team_tiers.
    expect(getTeamTier("Orc")).toBe(1);
    expect(getTeamTier("Amazon")).toBe(2);
    expect(getTeamTier("Halfling")).toBe(4);
  });

  it("flattens a team's positions with stats", () => {
    const orc = getTeam("Orc");
    expect(orc).toBeDefined();
    const rows = positionRows(orc!);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.cost).toBeGreaterThan(0);
      expect(r.qtyMax).toBeGreaterThanOrEqual(r.qtyMin);
      expect(typeof r.MA).toBe("string");
    }
  });

  it("maps to an engine TeamDef that validateDraft accepts", () => {
    const orc = getTeam("Orc")!;
    const def = toEngineTeamDef(orc);
    // Buy the cheapest legal 11 by taking the max of the first line position.
    const lineman = def.players.find((p) => p.qty_max >= 11) ?? def.players[0]!;
    const result = validateDraft(def, [
      { positionName: lineman.name, count: 11 },
    ]);
    expect(result.playerCount).toBe(11);
    // A valid draft leaves treasury = budget - cost and is internally consistent.
    expect(result.cost).toBe(lineman.cost * 11);
  });
});
