import { describe, it, expect } from "vitest";

import { canHire, rerollPurchaseCost, MAX_REROLLS } from "~/lib/roster-management.ts";

const positions = [
  { position: "Lineman", name: "Orc Lineman", cost: 50_000, qty_max: 16 },
  { position: "Blitzer", name: "Orc Blitzer", cost: 85_000, qty_max: 2 },
];

describe("rerollPurchaseCost", () => {
  it("doubles the base re-roll cost after creation", () => {
    expect(rerollPurchaseCost(60_000)).toBe(120_000);
  });
  it("caps re-rolls at 8", () => {
    expect(MAX_REROLLS).toBe(8);
  });
});

describe("canHire", () => {
  it("allows an affordable hire within limits", () => {
    expect(canHire(positions, {}, 11, 200_000, "Orc Blitzer")).toEqual({
      ok: true,
      cost: 85_000,
    });
  });
  it("blocks when the position cap is reached", () => {
    const r = canHire(positions, { "Orc Blitzer": 2 }, 13, 900_000, "Orc Blitzer");
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/Max 2/);
  });
  it("blocks when the roster is full (16)", () => {
    const r = canHire(positions, {}, 16, 900_000, "Orc Lineman");
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/full/);
  });
  it("blocks when treasury is short", () => {
    const r = canHire(positions, {}, 11, 10_000, "Orc Blitzer");
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/treasury/);
  });
});
