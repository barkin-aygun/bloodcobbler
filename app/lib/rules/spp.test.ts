import { describe, expect, it } from "vitest";

import { SPP_AWARDS, sppForEvents } from "./spp";

describe("SPP awards (BB2025)", () => {
  it("uses the printed per-event values", () => {
    expect(SPP_AWARDS).toEqual({
      completion: 1,
      throw_teammate: 1,
      deflection: 1,
      interception: 2,
      casualty: 2,
      touchdown: 3,
      mvp: 4,
    });
  });

  it("sums a game's events", () => {
    expect(
      sppForEvents([
        { type: "touchdown" }, // 3
        { type: "casualty" }, // 2
        { type: "interception" }, // 2
        { type: "completion" }, // 1
        { type: "mvp" }, // 4 (flat, not D3+3)
      ]),
    ).toBe(12);
  });

  it("allows a per-event override for house rules", () => {
    expect(sppForEvents([{ type: "mvp", amount: 6 }])).toBe(6);
  });
});
