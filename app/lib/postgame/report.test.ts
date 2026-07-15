import { describe, it, expect } from "vitest";

import {
  applyUpdate,
  buildAdvancement,
  buildCommitPlan,
  deriveScores,
  reportFromEvents,
  reportToEvents,
  reverseUpdate,
  type DevState,
  type PlayerState,
  type ReportInput,
} from "~/lib/postgame/report.ts";

const HOME = "team-home";
const AWAY = "team-away";

function player(id: string, spp = 0, advancements: { sppCost: number }[] = []): PlayerState {
  return { id, teamId: HOME, spp, advancements };
}

function report(over: Partial<ReportInput> = {}): ReportInput {
  return {
    homeTeamId: HOME,
    awayTeamId: AWAY,
    homeScore: 0,
    awayScore: 0,
    sppEvents: [],
    mvps: [],
    casualties: [],
    advancements: [],
    winnings: [],
    ...over,
  };
}

describe("buildCommitPlan — SPP", () => {
  it("sums event SPP plus a flat-4 MVP", () => {
    const plan = buildCommitPlan([player("p1")], report({
      sppEvents: [
        { playerId: "p1", type: "touchdown" }, // 3
        { playerId: "p1", type: "touchdown" }, // 3
        { playerId: "p1", type: "casualty" }, // 2
      ],
      mvps: [{ playerId: "p1" }], // 4
    }));
    expect(plan.errors).toEqual([]);
    expect(plan.playerUpdates[0]!.sppGained).toBe(12);
  });

  it("flags events for unknown players", () => {
    const plan = buildCommitPlan([player("p1")], report({
      sppEvents: [{ playerId: "ghost", type: "touchdown" }],
    }));
    expect(plan.errors.some((e) => e.includes("ghost"))).toBe(true);
  });
});

describe("buildCommitPlan — injuries", () => {
  it("applies a Lasting Injury (MNG + −1 characteristic)", () => {
    const plan = buildCommitPlan([player("p1")], report({
      casualties: [{ playerId: "p1", d16: 13, d6: 6 }], // lasting_injury, ST
    }));
    const u = plan.playerUpdates[0]!;
    expect(u.missingGamesDelta).toBe(1);
    expect(u.characteristicReductions).toEqual(["ST"]);
    expect(u.dead).toBe(false);
  });

  it("requires a D6 when the casualty causes a −1", () => {
    const plan = buildCommitPlan([player("p1")], report({
      casualties: [{ playerId: "p1", d16: 13 }],
    }));
    expect(plan.errors.some((e) => e.includes("lasting-injury"))).toBe(true);
  });

  it("marks a dead player", () => {
    const plan = buildCommitPlan([player("p1")], report({
      casualties: [{ playerId: "p1", d16: 16 }], // dead
    }));
    expect(plan.playerUpdates[0]!.dead).toBe(true);
  });
});

describe("buildCommitPlan — advancements", () => {
  it("buys an affordable advancement and prices the value increase", () => {
    // p1 earns a TD (3 SPP) this game, then buys a random primary skill (cost 3).
    const plan = buildCommitPlan([player("p1", 0)], report({
      sppEvents: [{ playerId: "p1", type: "touchdown" }],
      advancements: [{ playerId: "p1", type: "random_primary", value: "Block" }],
    }));
    expect(plan.errors).toEqual([]);
    const adv = plan.playerUpdates[0]!.newAdvancements[0]!;
    expect(adv.index).toBe(1);
    expect(adv.sppCost).toBe(3);
    expect(adv.kind).toBe("skill");
    // Block is an Elite skill: 20k primary + 10k elite bonus.
    expect(adv.valueGp).toBe(30_000);
  });

  it("rejects an unaffordable advancement", () => {
    const plan = buildCommitPlan([player("p1", 0)], report({
      sppEvents: [{ playerId: "p1", type: "touchdown" }], // 3 SPP
      advancements: [{ playerId: "p1", type: "chosen_primary", value: "Guard" }], // cost 6
    }));
    expect(plan.errors.some((e) => e.includes("cannot afford"))).toBe(true);
  });

  it("values a characteristic advancement", () => {
    const plan = buildCommitPlan([player("p1", 20)], report({
      advancements: [{ playerId: "p1", type: "characteristic", value: "ST" }],
    }));
    expect(plan.errors).toEqual([]);
    const adv = plan.playerUpdates[0]!.newAdvancements[0]!;
    expect(adv.kind).toBe("characteristic");
    expect(adv.valueGp).toBe(60_000);
  });
});

describe("buildAdvancement (shared single-advancement helper)", () => {
  it("builds an affordable skill advancement, pricing Elite +10k", () => {
    // First advancement (advNumber 1), random primary costs 3 SPP; 6 available.
    const r = buildAdvancement("random_primary", "Block", 1, 6);
    expect("advancement" in r).toBe(true);
    if (!("advancement" in r)) return;
    expect(r.advancement).toEqual({
      index: 1,
      type: "random_primary",
      kind: "skill",
      value: "Block", // Elite: 20k primary + 10k
      sppCost: 3,
      valueGp: 30_000,
    });
  });

  it("prices a non-Elite secondary skill", () => {
    const r = buildAdvancement("chosen_secondary", "Leap", 1, 20);
    expect(r).toEqual({
      advancement: {
        index: 1,
        type: "chosen_secondary",
        kind: "skill",
        value: "Leap",
        sppCost: 14,
        valueGp: 40_000,
      },
    });
  });

  it("prices a characteristic advancement", () => {
    const r = buildAdvancement("characteristic", "ST", 1, 14);
    expect(r).toEqual({
      advancement: {
        index: 1,
        type: "characteristic",
        kind: "characteristic",
        value: "ST",
        sppCost: 14,
        valueGp: 60_000,
      },
    });
  });

  it("uses the cost tier of the player's next advancement number", () => {
    // A 3rd chosen-primary advancement costs 12 SPP.
    const r = buildAdvancement("chosen_primary", "Guard", 3, 12);
    expect("advancement" in r && r.advancement.sppCost).toBe(12);
  });

  it("rejects an advancement the player cannot afford", () => {
    const r = buildAdvancement("chosen_primary", "Guard", 1, 5); // needs 6
    expect(r).toEqual({ error: `cannot afford chosen_primary (needs 6 SPP, has 5)` });
  });

  it("rejects an unknown characteristic", () => {
    const r = buildAdvancement("characteristic", "LUCK", 1, 99);
    expect("error" in r && r.error).toContain("unknown characteristic");
  });
});

describe("buildCommitPlan — winnings", () => {
  it("converts the D6 winnings roll to gold", () => {
    const plan = buildCommitPlan([], report({
      winnings: [{ teamId: HOME, d6: 4 }, { teamId: AWAY, d6: 1 }],
    }));
    expect(plan.teamUpdates).toEqual([
      { teamId: HOME, winningsGold: 40_000 },
      { teamId: AWAY, winningsGold: 10_000 },
    ]);
  });
});

describe("deriveScores", () => {
  const roster = [
    { id: "h1", teamId: HOME },
    { id: "h2", teamId: HOME },
    { id: "a1", teamId: AWAY },
  ];

  it("counts touchdown events per team as the score", () => {
    const r = report({
      sppEvents: [
        { playerId: "h1", type: "touchdown" },
        { playerId: "h2", type: "touchdown" },
        { playerId: "a1", type: "touchdown" },
        { playerId: "h1", type: "casualty" }, // not a touchdown → ignored
        { playerId: "a1", type: "completion" }, // ignored
      ],
    });
    expect(deriveScores(roster, r)).toEqual({ homeScore: 2, awayScore: 1 });
  });

  it("is 0–0 with no touchdowns", () => {
    expect(deriveScores(roster, report())).toEqual({ homeScore: 0, awayScore: 0 });
  });
});

describe("applyUpdate / reverseUpdate", () => {
  const base: DevState = {
    spp: 6,
    advancements: [{ sppCost: 3 } as never],
    missingGames: 0,
    niggling: 1,
    characteristicReductions: ["AV"],
    dead: false,
  };

  it("reverse is the exact inverse of apply", () => {
    // A plan that grants SPP, a new advancement (index 2), an injury, and death.
    const plan = buildCommitPlan(
      [{ id: "p1", teamId: "t", spp: base.spp, advancements: base.advancements }],
      {
        homeTeamId: "t",
        awayTeamId: "o",
        homeScore: 1,
        awayScore: 0,
        sppEvents: [{ playerId: "p1", type: "touchdown" }],
        mvps: [{ playerId: "p1" }],
        casualties: [{ playerId: "p1", d16: 14, d6: 6 }], // lasting: MNG + -ST
        advancements: [{ playerId: "p1", type: "random_primary", value: "Block" }],
        winnings: [],
      },
    );
    const u = plan.playerUpdates[0]!;
    const applied = applyUpdate(base, u);
    expect(applied.spp).toBe(base.spp + u.sppGained);
    expect(applied.advancements.length).toBe(base.advancements.length + 1);
    expect(reverseUpdate(applied, u)).toEqual(base);
  });
});

describe("report event (de)serialization", () => {
  it("round-trips a full report through append-only events", () => {
    const original = report({
      homeScore: 2,
      awayScore: 1,
      sppEvents: [
        { playerId: "p1", type: "touchdown" },
        { playerId: "p2", type: "casualty" },
      ],
      mvps: [{ playerId: "p1" }, { playerId: "p3" }],
      casualties: [{ playerId: "p9", d16: 13, d6: 6 }],
      advancements: [{ playerId: "p1", type: "random_primary", value: "Block" }],
      winnings: [{ teamId: HOME, d6: 4 }],
    });
    const events = reportToEvents(original);
    const rebuilt = reportFromEvents(events, {
      homeTeamId: HOME,
      awayTeamId: AWAY,
    });
    expect(rebuilt).toEqual(original);
  });
});
