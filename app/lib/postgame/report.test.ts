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
  type PlayerUpdate,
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

describe("buildCommitPlan — a game never buys advancements", () => {
  it("earns SPP but produces no advancements", () => {
    // A player earns SPP this game; the plan banks it and adds NO advancement —
    // advancements are bought separately in roster management (buildAdvancement).
    const plan = buildCommitPlan([player("p1", 0)], report({
      sppEvents: [{ playerId: "p1", type: "touchdown" }],
    }));
    expect(plan.errors).toEqual([]);
    expect(plan.playerUpdates[0]!.sppGained).toBe(3);
    expect(plan.playerUpdates[0]!.newAdvancements).toEqual([]);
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
    advancements: [
      { index: 1, type: "random_primary", kind: "skill", value: "Dodge", sppCost: 3, valueGp: 30_000 },
    ],
    missingGames: 0,
    niggling: 1,
    characteristicReductions: ["AV"],
    dead: false,
    departed: false,
  };

  it("reverse is the exact inverse of apply (incl. a historical advancement)", () => {
    // A game no longer buys advancements, but HISTORICAL stored plans may carry
    // newAdvancements — reversing them must be exact. Build such an update by hand
    // (SPP gain, a new advancement at index 2, an injury, and death).
    const u: PlayerUpdate = {
      playerId: "p1",
      sppGained: 7, // TD (3) + MVP (4)
      newAdvancements: [
        { index: 2, type: "random_primary", kind: "skill", value: "Block", sppCost: 4, valueGp: 30_000 },
      ],
      missingGamesDelta: 1,
      nigglingDelta: 0,
      characteristicReductions: ["ST"],
      dead: true,
    };
    const applied = applyUpdate(base, u);
    expect(applied.spp).toBe(base.spp + u.sppGained);
    expect(applied.advancements.length).toBe(base.advancements.length + 1);
    expect(applied.dead).toBe(true);
    expect(reverseUpdate(applied, u)).toEqual(base);
  });
});

describe("buildCommitPlan — Sevens progression", () => {
  it("banks no SPP: Sevens players never earn it", () => {
    const plan = buildCommitPlan(
      [player("p1")],
      report({
        style: "sevens",
        sppEvents: [
          { playerId: "p1", type: "touchdown" },
          { playerId: "p1", type: "casualty" },
        ],
        mvps: [{ playerId: "p1" }],
      }),
    );
    expect(plan.errors).toEqual([]);
    // The same report at eleven-a-side would bank 3 + 2 + 4 = 9.
    expect(plan.playerUpdates.find((u) => u.playerId === "p1")?.sppGained).toBe(0);
  });

  it("still records the events, so the score is derived and stats still count", () => {
    const r = report({
      style: "sevens",
      sppEvents: [{ playerId: "p1", type: "touchdown" }],
    });
    const scores = deriveScores([{ id: "p1", teamId: HOME }], r);
    expect(scores.homeScore).toBe(1);
  });

  it("awards one free randomly-rolled skill per team", () => {
    const plan = buildCommitPlan(
      [player("p1")],
      report({
        style: "sevens",
        sevensAdvancements: [
          { teamId: HOME, playerId: "p1", skill: "Block", tier: "primary" },
        ],
      }),
    );
    expect(plan.errors).toEqual([]);
    const adv = plan.playerUpdates[0]!.newAdvancements[0]!;
    expect(adv.value).toBe("Block");
    expect(adv.type).toBe("random_primary");
    // Free: Sevens has no SPP to spend, but the skill still adds Team Value —
    // Block is an Elite skill, so it is worth more than a plain primary.
    expect(adv.sppCost).toBe(0);
    expect(adv.valueGp).toBeGreaterThan(0);
  });

  it("indexes the new advancement after the player's existing ones", () => {
    const plan = buildCommitPlan(
      [player("p1", 0, [{ sppCost: 0 }, { sppCost: 0 }])],
      report({
        style: "sevens",
        sevensAdvancements: [
          { teamId: HOME, playerId: "p1", skill: "Dodge", tier: "secondary" },
        ],
      }),
    );
    expect(plan.playerUpdates[0]!.newAdvancements[0]!.index).toBe(3);
  });

  it("refuses a second advancement for the same team", () => {
    const plan = buildCommitPlan(
      [player("p1"), player("p2")],
      report({
        style: "sevens",
        sevensAdvancements: [
          { teamId: HOME, playerId: "p1", skill: "Block", tier: "primary" },
          { teamId: HOME, playerId: "p2", skill: "Dodge", tier: "primary" },
        ],
      }),
    );
    expect(plan.errors.join(" ")).toMatch(/1 player per game/);
  });

  it("refuses to advance a player killed in the same game", () => {
    const plan = buildCommitPlan(
      [player("p1")],
      report({
        style: "sevens",
        casualties: [{ playerId: "p1", d16: 16 }],
        sevensAdvancements: [
          { teamId: HOME, playerId: "p1", skill: "Block", tier: "primary" },
        ],
      }),
    );
    expect(plan.errors.join(" ")).toMatch(/killed in this game/);
  });

  it("rejects Sevens progression reported for an eleven-a-side game", () => {
    const plan = buildCommitPlan(
      [player("p1")],
      report({
        sevensAdvancements: [
          { teamId: HOME, playerId: "p1", skill: "Block", tier: "primary" },
        ],
      }),
    );
    expect(plan.errors.join(" ")).toMatch(/eleven-a-side/);
  });

  it("poaches a player whose Draft roll is at or under their skill count", () => {
    const plan = buildCommitPlan(
      [player("p1"), player("p2")],
      report({
        style: "sevens",
        sevensDraftRolls: [
          // 2 skills, rolled a 2 → poached.
          { playerId: "p1", d6: 2, skillsGained: 2 },
          // 2 skills, rolled a 3 → stays.
          { playerId: "p2", d6: 3, skillsGained: 2 },
        ],
      }),
    );
    expect(plan.errors).toEqual([]);
    expect(plan.playerUpdates.find((u) => u.playerId === "p1")?.departed).toBe(true);
    expect(plan.playerUpdates.find((u) => u.playerId === "p2")?.departed).toBe(false);
  });

  it("rejects a Draft roll for a player with no earned skills", () => {
    const plan = buildCommitPlan(
      [player("p1")],
      report({
        style: "sevens",
        sevensDraftRolls: [{ playerId: "p1", d6: 1, skillsGained: 0 }],
      }),
    );
    expect(plan.errors.join(" ")).toMatch(/not exposed to the Draft/);
  });

  it("reverses a poaching exactly, putting the player back", () => {
    const before: DevState = {
      spp: 0,
      advancements: [],
      missingGames: 0,
      niggling: 0,
      characteristicReductions: [],
      dead: false,
      departed: false,
    };
    const u: PlayerUpdate = {
      playerId: "p1",
      sppGained: 0,
      newAdvancements: [],
      missingGamesDelta: 0,
      nigglingDelta: 0,
      characteristicReductions: [],
      dead: false,
      departed: true,
    };
    const after = applyUpdate(before, u);
    expect(after.departed).toBe(true);
    expect(reverseUpdate(after, u)).toEqual(before);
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
      winnings: [{ teamId: HOME, d6: 4 }],
    });
    const events = reportToEvents(original);
    const rebuilt = reportFromEvents(events, {
      homeTeamId: HOME,
      awayTeamId: AWAY,
    });
    expect(rebuilt).toEqual(original);
  });

  it("round-trips a Sevens report, keeping its advancement and Draft rolls", () => {
    const original = report({
      style: "sevens",
      sppEvents: [{ playerId: "p1", type: "touchdown" }],
      sevensAdvancements: [
        { teamId: HOME, playerId: "p1", skill: "Sprint", tier: "secondary" },
      ],
      sevensDraftRolls: [{ playerId: "p2", d6: 5, skillsGained: 1 }],
    });
    const rebuilt = reportFromEvents(reportToEvents(original), {
      homeTeamId: HOME,
      awayTeamId: AWAY,
      style: "sevens",
    });
    expect(rebuilt).toEqual(original);
  });

  it("ignores historical player.advancement events (advancements moved to roster management)", () => {
    // A game filed before the move stored a player.advancement event; a
    // reconstructed report must simply skip it (never carry advancements).
    const events = [
      { type: "match.result_filed", playerId: null, payload: { homeScore: 1, awayScore: 0 } },
      { type: "match.touchdown", playerId: "p1", payload: { sppType: "touchdown" } },
      { type: "player.advancement", playerId: "p1", payload: { advType: "random_primary", value: "Block" } },
    ];
    const rebuilt = reportFromEvents(events, { homeTeamId: HOME, awayTeamId: AWAY });
    expect(rebuilt.sppEvents).toEqual([{ playerId: "p1", type: "touchdown" }]);
    expect("advancements" in rebuilt).toBe(false);
  });
});
