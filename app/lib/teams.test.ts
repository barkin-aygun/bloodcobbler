import { describe, it, expect } from "vitest";

import { getTeam } from "~/data/schema.ts";
import { canEnterCompetition, computeCtv } from "~/lib/teams.ts";

describe("computeCtv", () => {
  it("sums player base costs, advancement value, and equipment", () => {
    const orc = getTeam("Orc")!;
    const lineman = orc.players.find((p) => p.position === "Lineman")!;

    const players = [
      { baseCost: lineman.cost, advancements: [] },
      { baseCost: lineman.cost, advancements: [{ valueGp: 20_000 }] },
    ];
    const ctv = computeCtv(
      {
        teamDefName: "Orc",
        rerolls: 2,
        assistantCoaches: 1,
        cheerleaders: 0,
        apothecary: true,
      },
      players,
    );

    // 2 linemen + one +20k skill + 2 rerolls@rerollCost + 1 coach(10k) + apo(50k)
    const expected =
      lineman.cost * 2 +
      20_000 +
      2 * orc.reroll_cost +
      10_000 +
      50_000;
    expect(ctv).toBe(expected);
  });

  it("treats an unknown team as 0 re-roll cost", () => {
    const ctv = computeCtv(
      {
        teamDefName: "Not A Team",
        rerolls: 3,
        assistantCoaches: 0,
        cheerleaders: 0,
        apothecary: false,
      },
      [{ baseCost: 50_000, advancements: [] }],
    );
    expect(ctv).toBe(50_000); // reroll cost unknown -> contributes nothing
  });
});

describe("canEnterCompetition", () => {
  it("league teams only join leagues; tournament teams only join tournaments", () => {
    expect(canEnterCompetition("league", "league")).toBe(true);
    expect(canEnterCompetition("league", "tournament")).toBe(false); // drafted team can't enter a tournament
    expect(canEnterCompetition("tournament", "tournament")).toBe(true);
    expect(canEnterCompetition("tournament", "league")).toBe(false);
  });
  it("exhibitions accept either mode", () => {
    expect(canEnterCompetition("league", "exhibition")).toBe(true);
    expect(canEnterCompetition("tournament", "exhibition")).toBe(true);
  });
});
