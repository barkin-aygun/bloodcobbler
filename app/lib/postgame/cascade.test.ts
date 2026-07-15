import { describe, it, expect } from "vitest";

import type { CommitPlan } from "~/lib/postgame/report.ts";
import {
  editStrategy,
  grandfatherSppDeltas,
  isOverBudget,
  priorKilledPlayerIds,
} from "~/lib/postgame/cascade.ts";

function plan(updates: Partial<CommitPlan["playerUpdates"][number]>[]): CommitPlan {
  return {
    playerUpdates: updates.map((u) => ({
      playerId: u.playerId ?? "p",
      sppGained: u.sppGained ?? 0,
      newAdvancements: u.newAdvancements ?? [],
      missingGamesDelta: 0,
      nigglingDelta: 0,
      characteristicReductions: [],
      dead: u.dead ?? false,
    })),
    teamUpdates: [],
    errors: [],
  };
}

describe("editStrategy", () => {
  it("flag off ⇒ always reverse", () => {
    expect(editStrategy(false, false)).toBe("reverse");
    expect(editStrategy(true, false)).toBe("reverse");
  });
  it("flag on ⇒ reverse if latest, else grandfather", () => {
    expect(editStrategy(true, true)).toBe("reverse");
    expect(editStrategy(false, true)).toBe("grandfather");
  });
});

describe("grandfatherSppDeltas", () => {
  it("computes new − old SPP per player", () => {
    const prior = plan([{ playerId: "a", sppGained: 6 }, { playerId: "b", sppGained: 4 }]);
    const next = plan([{ playerId: "a", sppGained: 3 }, { playerId: "c", sppGained: 4 }]);
    const d = grandfatherSppDeltas(prior, next);
    expect(d.get("a")).toBe(-3); // 3 − 6
    expect(d.get("b")).toBe(-4); // 0 − 4
    expect(d.get("c")).toBe(4); // 4 − 0
  });
});

describe("priorKilledPlayerIds / isOverBudget", () => {
  it("finds killed players", () => {
    expect(priorKilledPlayerIds(plan([{ playerId: "x", dead: true }, { playerId: "y" }]))).toEqual(["x"]);
  });
  it("flags over-budget when spent exceeds SPP", () => {
    expect(isOverBudget(5, [{ sppCost: 6 }])).toBe(true);
    expect(isOverBudget(6, [{ sppCost: 6 }])).toBe(false);
  });
});
