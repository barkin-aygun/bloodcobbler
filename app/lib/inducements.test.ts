import { describe, it, expect } from "vitest";

import {
  INDUCEMENT_CATALOG,
  inducementByName,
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
