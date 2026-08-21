import { describe, it, expect } from "vitest";

import { canHire, rerollPurchaseCost, MAX_REROLLS } from "~/lib/roster-management.ts";
import { ELEVENS } from "~/lib/rules/index.ts";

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

describe("canHire and the Big Guy cap", () => {
  // Two Big Guy slots but only one allowed in total (Old World Alliance's shape).
  const withBigGuys = [
    { position: "Lineman", name: "Orc Lineman", cost: 50_000, qty_max: 16 },
    { position: "Big Guy", name: "Troll", cost: 115_000, qty_max: 1, keywords: ["Big Guy", "Troll"] },
    // Labelled Special, keyworded Big Guy — counted all the same.
    { position: "Special", name: "Runt Punter", cost: 90_000, qty_max: 1, keywords: ["Big Guy", "Ogre"] },
  ];

  it("allows the first Big Guy", () => {
    const r = canHire(withBigGuys, {}, 11, 900_000, "Troll", ELEVENS, 1);
    expect(r.ok).toBe(true);
  });

  it("blocks a second one hired through a different position", () => {
    const r = canHire(withBigGuys, { Troll: 1 }, 12, 900_000, "Runt Punter", ELEVENS, 1);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/Max 1 Big Guy/);
  });

  it("leaves non-Big-Guy hires alone", () => {
    const r = canHire(withBigGuys, { Troll: 1 }, 12, 900_000, "Orc Lineman", ELEVENS, 1);
    expect(r.ok).toBe(true);
  });

  it("does nothing when the roster states no limit", () => {
    const r = canHire(withBigGuys, { Troll: 1 }, 12, 900_000, "Runt Punter");
    expect(r.ok).toBe(true);
  });
});
