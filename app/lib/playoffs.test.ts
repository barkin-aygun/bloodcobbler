import { describe, it, expect } from "vitest";

import {
  firstRoundPairs,
  isPowerOfTwo,
  losersAdvance,
  losersLadder,
  parentSlot,
  seedOrder,
  totalLosersRounds,
  totalRounds,
  wbLoserDrop,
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

describe("double-elim losers ladder", () => {
  it("builds the ladder for n=8 (2R-2 rounds, alternating counts)", () => {
    expect(totalLosersRounds(8)).toBe(4);
    expect(losersLadder(8)).toEqual([
      { round: 1, count: 2 },
      { round: 2, count: 2 },
      { round: 3, count: 1 },
      { round: 4, count: 1 },
    ]);
  });

  it("drops winners-bracket losers into the ladder", () => {
    expect(wbLoserDrop(1, 3)).toEqual({ lbRound: 1, matchIndex: 1, slot: "away" });
    expect(wbLoserDrop(2, 1)).toEqual({ lbRound: 2, matchIndex: 1, slot: "away" });
    expect(wbLoserDrop(3, 0)).toEqual({ lbRound: 4, matchIndex: 0, slot: "away" });
  });

  it("advances losers-bracket winners (minor→home, major→parentSlot, last→champion)", () => {
    expect(losersAdvance(1, 0, 4)).toEqual({ toRound: 2, matchIndex: 0, slot: "home" });
    expect(losersAdvance(2, 1, 4)).toEqual({ toRound: 3, matchIndex: 0, slot: "away" });
    expect(losersAdvance(4, 0, 4)).toBe("champion");
  });
});
