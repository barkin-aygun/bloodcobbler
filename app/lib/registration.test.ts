import { describe, expect, it } from "vitest";

import { buildRegistration, type DeclaredPlayer } from "./registration.ts";
import { ASSISTANT_COACH_COST, type TeamDef } from "./rules/index.ts";

const TEAM: TeamDef = {
  name: "Testers",
  apothecary: true,
  rerollCost: 60_000,
  players: [
    { position: "Lineman", name: "Test Lineman", cost: 50_000, qty_max: 16 },
    { position: "Blitzer", name: "Test Blitzer", cost: 90_000, qty_max: 2 },
  ],
};

/** A squad of `n` linemen with no history — the legal baseline for these tests. */
function linemen(n: number, extra: Partial<DeclaredPlayer> = {}): DeclaredPlayer[] {
  return Array.from({ length: n }, (_, i) => ({
    positionName: "Lineman",
    name: `Lino ${i + 1}`,
    ...extra,
  }));
}

const EQUIP = {
  rerolls: 0,
  assistantCoaches: 0,
  cheerleaders: 0,
  apothecary: false,
};

function register(
  players: DeclaredPlayer[],
  over: Partial<Parameters<typeof buildRegistration>[1]> = {},
  opts: Parameters<typeof buildRegistration>[2] = {},
) {
  return buildRegistration(
    TEAM,
    { players, equipment: EQUIP, treasury: 0, dedicatedFans: 1, ...over },
    opts,
  );
}

describe("buildRegistration", () => {
  it("accepts a legal fresh squad and resolves the position's real name and cost", () => {
    const out = register(linemen(11));
    expect(out.ok).toBe(true);
    expect(out.errors).toEqual([]);
    expect(out.players).toHaveLength(11);
    expect(out.players[0]!.positionName).toBe("Test Lineman");
    expect(out.players[0]!.baseCost).toBe(50_000);
    expect(out.ctv).toBe(11 * 50_000);
  });

  it("derives career SPP from the declared advancements rather than trusting input", () => {
    // random_primary costs 3 SPP for a 1st advancement, 4 for a 2nd.
    const squad = linemen(11);
    squad[0]!.advancements = [
      { type: "random_primary", value: "Sure Hands" },
      { type: "random_primary", value: "Dodge" },
    ];
    const out = register(squad);
    expect(out.ok).toBe(true);
    const dev = out.players[0]!;
    expect(dev.advancements.map((a) => a.sppCost)).toEqual([3, 4]);
    expect(dev.advancements.map((a) => a.index)).toEqual([1, 2]);
    expect(dev.spp).toBe(7);
  });

  it("adds declared unspent SPP on top of what the advancements cost", () => {
    const squad = linemen(11);
    squad[0]!.advancements = [{ type: "random_primary", value: "Block" }];
    squad[0]!.bankedSpp = 5;
    const out = register(squad);
    expect(out.players[0]!.spp).toBe(3 + 5);
    expect(out.bankedSpp).toBe(5);
    expect(out.totalSpp).toBe(8);
  });

  it("values advancements into CTV, including the Elite skill premium", () => {
    const squad = linemen(11);
    // Block is an Elite skill: primary 20k + 10k elite.
    squad[0]!.advancements = [{ type: "random_primary", value: "Block" }];
    const out = register(squad);
    expect(out.ctv).toBe(11 * 50_000 + 30_000);
  });

  it("counts staff and re-rolls in CTV at the team's own re-roll cost", () => {
    const out = register(linemen(11), {
      equipment: { ...EQUIP, rerolls: 2, assistantCoaches: 1 },
    });
    expect(out.ctv).toBe(11 * 50_000 + 2 * 60_000 + ASSISTANT_COACH_COST);
  });

  it("enforces squad size and per-position maxima", () => {
    expect(register(linemen(10)).ok).toBe(false);
    const tooManyBlitzers = [
      ...linemen(8),
      ...Array.from({ length: 3 }, () => ({ positionName: "Blitzer" })),
    ];
    const out = register(tooManyBlitzers);
    expect(out.ok).toBe(false);
    expect(out.errors.join(" ")).toMatch(/Too many Blitzer/);
  });

  it("rejects a position the roster does not have", () => {
    const squad = linemen(11);
    squad[0]!.positionName = "Ogre";
    const out = register(squad);
    expect(out.ok).toBe(false);
    expect(out.errors.join(" ")).toMatch(/no player type "Ogre"/);
  });

  it("rejects the same skill taken twice by one player", () => {
    const squad = linemen(11);
    squad[0]!.advancements = [
      { type: "random_primary", value: "Block" },
      { type: "chosen_primary", value: "Block" },
    ];
    const out = register(squad);
    expect(out.ok).toBe(false);
    expect(out.errors.join(" ")).toMatch(/has "Block" twice/);
  });

  it("rejects a skill the position could not have taken", () => {
    const squad = linemen(11);
    squad[0]!.advancements = [{ type: "random_primary", value: "Hail Mary Pass" }];
    const out = register(squad, {}, { skillsFor: () => ["Block", "Dodge"] });
    expect(out.ok).toBe(false);
    expect(out.errors.join(" ")).toMatch(/not a primary skill/);
  });

  it("allows a skill that the lookup permits", () => {
    const squad = linemen(11);
    squad[0]!.advancements = [{ type: "random_primary", value: "Block" }];
    const out = register(squad, {}, { skillsFor: () => ["Block", "Dodge"] });
    expect(out.ok).toBe(true);
  });

  it("rejects an unknown characteristic", () => {
    const squad = linemen(11);
    squad[0]!.advancements = [{ type: "characteristic", value: "LK" }];
    const out = register(squad);
    expect(out.ok).toBe(false);
    expect(out.errors.join(" ")).toMatch(/unknown characteristic/);
  });

  it("carries injuries through to the persisted player", () => {
    const squad = linemen(11);
    squad[0]!.niggling = 2;
    squad[0]!.missingGames = 1;
    squad[0]!.characteristicReductions = ["MA"];
    const out = register(squad);
    expect(out.ok).toBe(true);
    expect(out.players[0]!.niggling).toBe(2);
    expect(out.players[0]!.missingGames).toBe(1);
    expect(out.players[0]!.characteristicReductions).toEqual(["MA"]);
  });

  it("rejects two players wearing the same shirt number", () => {
    const squad = linemen(11);
    squad.forEach((p, i) => (p.number = i + 1));
    squad[3]!.number = 1;
    const out = register(squad);
    expect(out.ok).toBe(false);
    expect(out.errors.join(" ")).toMatch(/wearing #1/);
  });

  it("accepts a squad with unique shirt numbers and keeps them", () => {
    const squad = linemen(11);
    squad.forEach((p, i) => (p.number = i + 1));
    const out = register(squad);
    expect(out.ok).toBe(true);
    expect(out.players.map((p) => p.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it("rejects a negative treasury and out-of-range Dedicated Fans", () => {
    expect(register(linemen(11), { treasury: -1 }).ok).toBe(false);
    expect(register(linemen(11), { dedicatedFans: 0 }).ok).toBe(false);
    expect(register(linemen(11), { dedicatedFans: 7 }).ok).toBe(false);
    expect(register(linemen(11), { dedicatedFans: 6 }).ok).toBe(true);
  });

  it("blocks an apothecary on a roster that may not take one", () => {
    const noApo: TeamDef = { ...TEAM, apothecary: false };
    const out = buildRegistration(noApo, {
      players: linemen(11),
      equipment: { ...EQUIP, apothecary: true },
      treasury: 0,
      dedicatedFans: 1,
    });
    expect(out.ok).toBe(false);
    expect(out.errors.join(" ")).toMatch(/cannot take an apothecary/);
  });

  it("reports every problem at once rather than stopping at the first", () => {
    const squad = linemen(10);
    squad[0]!.advancements = [{ type: "characteristic", value: "ZZ" }];
    const out = register(squad, { treasury: -5 });
    expect(out.errors.length).toBeGreaterThanOrEqual(3);
  });
});
