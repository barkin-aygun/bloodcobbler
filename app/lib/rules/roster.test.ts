import { describe, expect, it } from "vitest";

import { teamValue, validateDraft, type TeamDef } from "./roster";

// A small stand-in roster (costs chosen so 11 linemen + 3 rerolls = under 1M).
const TEAM: TeamDef = {
  name: "Test Orcs",
  apothecary: true,
  rerollCost: 60_000,
  players: [
    { position: "Lineman", name: "Orc Lineman", cost: 50_000, qty_max: 12 },
    { position: "Blitzer", name: "Orc Blitzer", cost: 90_000, qty_max: 4 },
    { position: "Troll", name: "Troll", cost: 115_000, qty_max: 1 },
  ],
};

describe("validateDraft", () => {
  it("accepts a legal team within budget", () => {
    const r = validateDraft(
      TEAM,
      [
        { positionName: "Lineman", count: 9 },
        { positionName: "Blitzer", count: 2 },
      ],
      { rerolls: 2, assistantCoaches: 0, cheerleaders: 0, apothecary: true },
    );
    expect(r.ok).toBe(true);
    expect(r.playerCount).toBe(11);
    // 9*50k + 2*90k + 2*60k + 50k = 450k + 180k + 120k + 50k = 800k
    expect(r.cost).toBe(800_000);
    expect(r.treasury).toBe(200_000);
  });

  it("rejects fewer than 11 players", () => {
    const r = validateDraft(TEAM, [{ positionName: "Lineman", count: 10 }]);
    expect(r.ok).toBe(false);
    expect(r.errors.join(" ")).toMatch(/at least 11/);
  });

  it("rejects exceeding a position maximum", () => {
    const r = validateDraft(TEAM, [
      { positionName: "Lineman", count: 11 },
      { positionName: "Blitzer", count: 5 },
    ]);
    expect(r.ok).toBe(false);
    // The roster's own name for the position, not the generic category.
    expect(r.errors.join(" ")).toMatch(/Too many Orc Blitzer/);
  });

  it("rejects an unknown player type", () => {
    const r = validateDraft(TEAM, [
      { positionName: "Lineman", count: 11 },
      { positionName: "Werewolf", count: 1 },
    ]);
    expect(r.ok).toBe(false);
    expect(r.errors.join(" ")).toMatch(/no player type "Werewolf"/);
  });

  it("rejects going over the 1M budget", () => {
    const r = validateDraft(TEAM, [
      { positionName: "Lineman", count: 12 },
      { positionName: "Blitzer", count: 4 },
      { positionName: "Troll", count: 1 },
    ]);
    // 12*50k + 4*90k + 115k = 600k + 360k + 115k = 1,075k
    expect(r.ok).toBe(false);
    expect(r.errors.join(" ")).toMatch(/Over budget/);
  });

  it("blocks an apothecary for teams that cannot take one", () => {
    const undead: TeamDef = { ...TEAM, name: "Undead", apothecary: false };
    const r = validateDraft(
      undead,
      [{ positionName: "Lineman", count: 11 }],
      { rerolls: 0, assistantCoaches: 0, cheerleaders: 0, apothecary: true },
    );
    expect(r.ok).toBe(false);
    expect(r.errors.join(" ")).toMatch(/cannot take an apothecary/);
  });
});

describe("teamValue", () => {
  it("sums base costs, advancement value, and equipment", () => {
    const tv = teamValue(
      [
        { baseCost: 50_000, advancements: [] },
        { baseCost: 90_000, advancements: [{ valueGp: 20_000 }] },
      ],
      {
        rerolls: 1,
        rerollCost: 60_000,
        assistantCoaches: 1,
        cheerleaders: 0,
        apothecary: true,
      },
    );
    // players: 50k + (90k+20k) = 160k; equip: 60k + 10k + 50k = 120k
    expect(tv).toBe(280_000);
  });
});
