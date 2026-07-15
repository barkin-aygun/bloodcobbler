import { describe, it, expect } from "vitest";

import {
  INDUCEMENT_CATALOG,
  inducementByName,
  inducementTreasuryDelta,
  pettyCash,
} from "~/lib/inducements.ts";

describe("inducements catalog", () => {
  it("loads priceable common inducements (excludes Star Player)", () => {
    expect(INDUCEMENT_CATALOG.length).toBeGreaterThan(0);
    expect(inducementByName("Star Player")).toBeUndefined();
    const bribe = inducementByName("Bribe");
    expect(bribe?.cost).toBe(100_000);
  });
});

describe("pettyCash", () => {
  it("awards the TV gap to the lower-value team", () => {
    expect(pettyCash(1_000_000, 1_150_000)).toEqual({
      underdog: "home",
      amount: 150_000,
    });
    expect(pettyCash(1_200_000, 1_000_000)).toEqual({
      underdog: "away",
      amount: 200_000,
    });
  });

  it("is zero when Team Values are equal", () => {
    expect(pettyCash(1_000_000, 1_000_000)).toEqual({
      underdog: null,
      amount: 0,
    });
  });
});

describe("inducementTreasuryDelta", () => {
  it("spends petty cash first (free), then treasury", () => {
    // allowance 100k. First 100k of spend is free; beyond that hits treasury.
    expect(inducementTreasuryDelta(0, 100_000, 100_000)).toBe(0); // within allowance
    expect(inducementTreasuryDelta(100_000, 50_000, 100_000)).toBe(50_000); // beyond
    expect(inducementTreasuryDelta(0, 150_000, 100_000)).toBe(50_000); // 50k over
  });
  it("refunds the treasury portion on removal", () => {
    // team had spent 150k (allowance 100k → 50k from treasury); remove a 50k item.
    expect(inducementTreasuryDelta(150_000, -50_000, 100_000)).toBe(-50_000);
    // remove an item fully within petty cash → no treasury change.
    expect(inducementTreasuryDelta(80_000, -30_000, 100_000)).toBe(0);
  });
  it("favourite (allowance 0) pays full cost from treasury", () => {
    expect(inducementTreasuryDelta(0, 60_000, 0)).toBe(60_000);
  });
});
