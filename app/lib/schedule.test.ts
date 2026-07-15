import { describe, it, expect } from "vitest";

import { roundRobin } from "~/lib/schedule.ts";

function pairKey(a: string, b: string) {
  return [a, b].sort().join("|");
}

describe("roundRobin", () => {
  it("returns nothing for fewer than two teams", () => {
    expect(roundRobin([])).toEqual([]);
    expect(roundRobin(["a"])).toEqual([]);
  });

  it("pairs every team once for an even count", () => {
    const f = roundRobin(["a", "b", "c", "d"]);
    expect(f).toHaveLength(6); // C(4,2)
    const pairs = new Set(f.map((x) => pairKey(x.homeTeamId, x.awayTeamId)));
    expect(pairs.size).toBe(6);
    expect(Math.max(...f.map((x) => x.round))).toBe(3);
  });

  it("handles odd counts with a bye each round", () => {
    const f = roundRobin(["a", "b", "c"]);
    expect(f).toHaveLength(3); // C(3,2)
    const pairs = new Set(f.map((x) => pairKey(x.homeTeamId, x.awayTeamId)));
    expect(pairs.size).toBe(3);
    // No team plays itself.
    expect(f.every((x) => x.homeTeamId !== x.awayTeamId)).toBe(true);
  });
});
