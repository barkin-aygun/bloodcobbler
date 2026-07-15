import { describe, it, expect } from "vitest";

import {
  firstRoundPairs,
  isPowerOfTwo,
  parentSlot,
  seedOrder,
  totalRounds,
} from "~/lib/playoffs.ts";

describe("bracket math", () => {
  it("validates power-of-two sizes", () => {
    expect(isPowerOfTwo(8)).toBe(true);
    expect(isPowerOfTwo(6)).toBe(false);
    expect(totalRounds(8)).toBe(3);
  });

  it("produces standard seed order", () => {
    expect(seedOrder(2)).toEqual([1, 2]);
    expect(seedOrder(4)).toEqual([1, 4, 2, 3]);
    expect(seedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
  });

  it("pairs the first round 1v8, 4v5, …", () => {
    expect(firstRoundPairs(8)).toEqual([
      [1, 8],
      [4, 5],
      [2, 7],
      [3, 6],
    ]);
  });

  it("maps winners to their parent slot", () => {
    expect(parentSlot(0)).toEqual({ parentIndex: 0, slot: "home" });
    expect(parentSlot(1)).toEqual({ parentIndex: 0, slot: "away" });
    expect(parentSlot(3)).toEqual({ parentIndex: 1, slot: "away" });
  });
});
