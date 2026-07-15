import { describe, it, expect } from "vitest";

import { eligibleStars, isStarEligible } from "~/lib/star-players.ts";

describe("eligibleStars", () => {
  it("returns stars aligned to the team, cheapest first", () => {
    const orc = eligibleStars("Orc");
    expect(orc.length).toBeGreaterThan(0);
    for (let i = 1; i < orc.length; i++) {
      expect(orc[i]!.cost).toBeGreaterThanOrEqual(orc[i - 1]!.cost);
    }
  });

  it("excludes stars not aligned to the team", () => {
    // Anqi Panqi is Amazon/Lizardmen only — not eligible for Dwarf.
    expect(isStarEligible("Dwarf", "Anqi Panqi")).toBeUndefined();
    expect(isStarEligible("Amazon", "Anqi Panqi")).toBeDefined();
  });
});
