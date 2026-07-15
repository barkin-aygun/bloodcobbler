import { describe, it, expect } from "vitest";

import { winningsGold } from "~/lib/winnings.ts";

describe("winningsGold", () => {
  it("simplified mode: D6 × 10k (ignores Dedicated Fans)", () => {
    expect(winningsGold(4, 3, false)).toBe(40_000);
  });
  it("full formula: (D6 + Dedicated Fans) × 10k", () => {
    expect(winningsGold(4, 3, true)).toBe(70_000);
    expect(winningsGold(1, 6, true)).toBe(70_000);
  });
});
