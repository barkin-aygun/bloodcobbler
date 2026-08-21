import { describe, expect, it } from "vitest";

import {
  ELEVENS,
  RULESETS,
  canPlay,
  rulesetFor,
  toTeamStyle,
} from "./ruleset";
import {
  countSpecialists,
  isLineman,
  teamValue,
  validateDraft,
  type TeamDef,
} from "./roster";
import { SEVENS, SEVENS_DRAFT, draftExposure } from "./sevens";

// A stand-in roster with a mix of Linemen and specialists. Costs are chosen so
// the Sevens budget (600k) actually bites.
const TEAM: TeamDef = {
  name: "Test Orcs",
  apothecary: true,
  rerollCost: 60_000,
  players: [
    {
      position: "Lineman",
      name: "Orc Lineman",
      cost: 50_000,
      qty_max: 12,
      keywords: ["Orc", "Lineman"],
    },
    {
      position: "Blitzer",
      name: "Orc Blitzer",
      cost: 90_000,
      qty_max: 4,
      keywords: ["Orc", "Blitzer"],
    },
    {
      position: "Big Guy",
      name: "Troll",
      cost: 115_000,
      qty_max: 1,
      keywords: ["Orc", "Big Guy"],
    },
  ],
};

const NO_EQUIPMENT = {
  rerolls: 0,
  assistantCoaches: 0,
  cheerleaders: 0,
  apothecary: false,
};

describe("team styles", () => {
  it("resolves a style to its ruleset, defaulting to eleven-a-side", () => {
    expect(rulesetFor("sevens")).toBe(SEVENS);
    expect(rulesetFor("elevens")).toBe(ELEVENS);
    expect(rulesetFor(null)).toBe(ELEVENS);
    expect(rulesetFor(undefined)).toBe(ELEVENS);
    expect(RULESETS.sevens.style).toBe("sevens");
  });

  it("narrows unknown input to a known style", () => {
    expect(toTeamStyle("sevens")).toBe("sevens");
    expect(toTeamStyle("elevens")).toBe("elevens");
    expect(toTeamStyle("nonsense")).toBe("elevens");
    expect(toTeamStyle(undefined)).toBe("elevens");
  });

  it("only lets teams of the same style play each other", () => {
    expect(canPlay("sevens", "sevens")).toBe(true);
    expect(canPlay("elevens", "elevens")).toBe(true);
    expect(canPlay("sevens", "elevens")).toBe(false);
  });
});

describe("isLineman", () => {
  it("reads the Lineman keyword", () => {
    expect(isLineman(TEAM.players[0]!)).toBe(true);
    expect(isLineman(TEAM.players[1]!)).toBe(false);
  });

  it("falls back to the position label when a team carries no keywords", () => {
    // The vendored data has no keywords at all for Slann; without this the
    // whole team would count against the Sevens non-Lineman cap.
    expect(isLineman({ position: "Lineman", name: "Slann Lineman", cost: 0, qty_max: 16 })).toBe(true);
    expect(isLineman({ position: "Catcher", name: "Slann Catcher", cost: 0, qty_max: 2 })).toBe(false);
  });
});

describe("drafting a Sevens team", () => {
  it("accepts seven players inside the 600k budget", () => {
    const r = validateDraft(
      TEAM,
      [
        { positionName: "Lineman", count: 6 },
        { positionName: "Blitzer", count: 1 },
      ],
      NO_EQUIPMENT,
      SEVENS,
    );
    expect(r.ok).toBe(true);
    expect(r.playerCount).toBe(7);
    // 6*50k + 90k = 390k, leaving 210k of the 600k budget.
    expect(r.cost).toBe(390_000);
    expect(r.treasury).toBe(210_000);
  });

  it("uses the 600k Sevens budget, not the 1M one", () => {
    const selections = [
      { positionName: "Lineman", count: 7 },
      { positionName: "Blitzer", count: 3 },
    ];
    // 7*50k + 3*90k = 620k — legal at eleven-a-side's budget, over at Sevens.
    expect(validateDraft(TEAM, selections, NO_EQUIPMENT, SEVENS).errors.join(" ")).toMatch(
      /Over budget/,
    );
    expect(validateDraft(TEAM, selections, NO_EQUIPMENT, ELEVENS).errors.join(" ")).not.toMatch(
      /Over budget/,
    );
  });

  it("rejects fewer than seven players", () => {
    const r = validateDraft(
      TEAM,
      [{ positionName: "Lineman", count: 6 }],
      NO_EQUIPMENT,
      SEVENS,
    );
    expect(r.ok).toBe(false);
    expect(r.errors.join(" ")).toMatch(/at least 7 players/);
  });

  // Reported from production: a coach drafted a 595k Sevens side and the 5k
  // left over never reached their treasury. The draft path is not where that
  // happened — every gp under the budget becomes treasury, staff included.
  it("banks every gp left under the budget, staff and all", () => {
    const r = validateDraft(
      TEAM,
      [
        { positionName: "Lineman", count: 3 },
        { positionName: "Blitzer", count: 1 },
        { positionName: "Big Guy", count: 1 },
      ],
      { rerolls: 0, assistantCoaches: 1, cheerleaders: 1, apothecary: false },
      SEVENS,
    );
    // 3*50k + 90k + 115k players + 2*20k staff = 395k of the 600k budget.
    expect(r.cost).toBe(395_000);
    expect(r.treasury).toBe(205_000);
    expect(r.treasury).toBe(600_000 - r.cost);
  });

  it("rejects more than eleven players", () => {
    const r = validateDraft(
      TEAM,
      [{ positionName: "Lineman", count: 12 }],
      NO_EQUIPMENT,
      SEVENS,
    );
    expect(r.ok).toBe(false);
    expect(r.errors.join(" ")).toMatch(/at most 11 players/);
  });

  it("caps non-Linemen at four", () => {
    const r = validateDraft(
      TEAM,
      [
        { positionName: "Lineman", count: 3 },
        { positionName: "Blitzer", count: 4 },
        { positionName: "Big Guy", count: 1 },
      ],
      NO_EQUIPMENT,
      SEVENS,
    );
    expect(r.ok).toBe(false);
    expect(r.errors.join(" ")).toMatch(/at most 4 players who are not Linemen/);
  });

  it("allows exactly four non-Linemen", () => {
    const r = validateDraft(
      TEAM,
      [
        { positionName: "Lineman", count: 4 },
        { positionName: "Blitzer", count: 3 },
        { positionName: "Big Guy", count: 1 },
      ],
      NO_EQUIPMENT,
      SEVENS,
    );
    expect(r.errors.join(" ")).not.toMatch(/not Linemen/);
  });

  it("does not cap non-Linemen at eleven-a-side", () => {
    const r = validateDraft(
      TEAM,
      [
        { positionName: "Lineman", count: 7 },
        { positionName: "Blitzer", count: 4 },
      ],
      NO_EQUIPMENT,
      ELEVENS,
    );
    expect(r.errors.join(" ")).not.toMatch(/not Linemen/);
  });

  it("charges double for re-rolls and caps them at six", () => {
    const withRerolls = validateDraft(
      TEAM,
      [{ positionName: "Lineman", count: 7 }],
      { ...NO_EQUIPMENT, rerolls: 2 },
      SEVENS,
    );
    // 7*50k = 350k, plus 2 re-rolls at DOUBLE 60k = 240k.
    expect(withRerolls.cost).toBe(590_000);

    const tooMany = validateDraft(
      TEAM,
      [{ positionName: "Lineman", count: 7 }],
      { ...NO_EQUIPMENT, rerolls: 7 },
      SEVENS,
    );
    expect(tooMany.errors.join(" ")).toMatch(/at most 6 re-rolls/);
  });
});

describe("Sevens Team Value", () => {
  it("values staff and re-rolls at Sevens prices", () => {
    const players = [{ baseCost: 50_000, advancements: [] }];
    const equipment = {
      rerolls: 1,
      rerollCost: 60_000,
      assistantCoaches: 1,
      cheerleaders: 1,
      apothecary: true,
    };
    // Sevens: 50k + (60k*2) + 20k + 20k + 80k = 290k
    expect(teamValue(players, equipment, SEVENS)).toBe(290_000);
    // Eleven-a-side: 50k + 60k + 10k + 10k + 50k = 180k
    expect(teamValue(players, equipment, ELEVENS)).toBe(180_000);
  });
});

describe("The Draft (poaching)", () => {
  it("exposes only players who have earned skills", () => {
    expect(draftExposure(0)).toEqual({ exposed: false, threshold: 0 });
    expect(draftExposure(1)).toEqual({ exposed: true, threshold: 1 });
    expect(draftExposure(3)).toEqual({ exposed: true, threshold: 3 });
  });

  it("cannot exceed the die, so a very skilled player always leaves", () => {
    expect(draftExposure(9).threshold).toBe(SEVENS_DRAFT.die);
  });
});

describe("countSpecialists", () => {
  // A specialist is anyone who is not a Lineman — what Sevens caps at four.
  it("counts everyone who is not a Lineman", () => {
    const n = countSpecialists(TEAM.players, (p) =>
      ({ "Orc Lineman": 4, "Orc Blitzer": 2, Troll: 1 })[p.name] ?? 0);
    expect(n).toBe(3);
  });

  it("is zero for an all-Lineman squad", () => {
    expect(countSpecialists(TEAM.players, (p) => (isLineman(p) ? 7 : 0))).toBe(0);
  });

  it("agrees with the cap the draft enforces", () => {
    const selections = [
      { positionName: "Lineman", count: 3 },
      { positionName: "Blitzer", count: 4 },
      { positionName: "Big Guy", count: 1 },
    ];
    const taken: Record<string, number> = { "Orc Lineman": 3, "Orc Blitzer": 4, Troll: 1 };
    const n = countSpecialists(TEAM.players, (p) => taken[p.name] ?? 0);
    expect(n).toBe(5);
    expect(n).toBeGreaterThan(SEVENS.maxNonLinemen!);
    const r = validateDraft(TEAM, selections, NO_EQUIPMENT, SEVENS);
    expect(r.errors.join(" ")).toMatch(/at most 4 players who are not Linemen/);
  });
});
