import { describe, expect, it } from "vitest";

import { isBigGuy, teamValue, validateDraft, type TeamDef } from "./roster";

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
      { rerolls: 2, assistantCoaches: 0, cheerleaders: 0, apothecary: true, dedicatedFans: 1 },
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
      { rerolls: 0, assistantCoaches: 0, cheerleaders: 0, apothecary: true, dedicatedFans: 1 },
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

describe("Big Guy limit", () => {
  // Chaos Renegade's shape: four Big Guys at one each, but only three allowed.
  const RENEGADE: TeamDef = {
    name: "Test Renegades",
    apothecary: true,
    rerollCost: 70_000,
    bigGuyLimit: 3,
    players: [
      { position: "Lineman", name: "Renegade Human", cost: 50_000, qty_max: 16, keywords: ["Human", "Lineman"] },
      { position: "Big Guy", name: "Test Ogre", cost: 140_000, qty_max: 1, keywords: ["Big Guy", "Ogre"] },
      { position: "Big Guy", name: "Test Troll", cost: 115_000, qty_max: 1, keywords: ["Big Guy", "Troll"] },
      { position: "Big Guy", name: "Test Minotaur", cost: 150_000, qty_max: 1, keywords: ["Big Guy", "Minotaur"] },
      // Labelled Special, keyworded Big Guy — the Runt Punter case.
      { position: "Special", name: "Test Runt Punter", cost: 90_000, qty_max: 1, keywords: ["Big Guy", "Ogre", "Thrower"] },
    ],
  };

  const draft = (sel: { positionName: string; count: number }[]) =>
    validateDraft(RENEGADE, sel);

  it("allows Big Guys up to the team's limit", () => {
    const r = draft([
      { positionName: "Renegade Human", count: 8 },
      { positionName: "Test Ogre", count: 1 },
      { positionName: "Test Troll", count: 1 },
      { positionName: "Test Minotaur", count: 1 },
    ]);
    expect(r.errors.join(" ")).not.toMatch(/Big Guy/);
  });

  it("rejects one more than the limit, though every position is inside its own max", () => {
    const r = draft([
      { positionName: "Renegade Human", count: 7 },
      { positionName: "Test Ogre", count: 1 },
      { positionName: "Test Troll", count: 1 },
      { positionName: "Test Minotaur", count: 1 },
      { positionName: "Test Runt Punter", count: 1 },
    ]);
    expect(r.ok).toBe(false);
    expect(r.errors.join(" ")).toMatch(/at most 3 Big Guys \(has 4\)/);
    // Each of the four stayed within qty_max, so nothing else complained.
    expect(r.errors.join(" ")).not.toMatch(/Too many/);
  });

  it("counts the keyword, not the label", () => {
    expect(isBigGuy(RENEGADE.players[4]!)).toBe(true); // Special-labelled
    expect(isBigGuy(RENEGADE.players[0]!)).toBe(false);
  });

  it("falls back to the label when a position carries no keywords", () => {
    expect(isBigGuy({ position: "Big Guy", name: "Kroxigor", cost: 1, qty_max: 1 })).toBe(true);
  });

  it("leaves a team with no stated limit alone", () => {
    const noLimit: TeamDef = { ...RENEGADE, bigGuyLimit: undefined };
    const r = validateDraft(noLimit, [
      { positionName: "Renegade Human", count: 7 },
      { positionName: "Test Ogre", count: 1 },
      { positionName: "Test Troll", count: 1 },
      { positionName: "Test Minotaur", count: 1 },
      { positionName: "Test Runt Punter", count: 1 },
    ]);
    expect(r.errors.join(" ")).not.toMatch(/Big Guy/);
  });
});
