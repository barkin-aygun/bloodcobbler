import { describe, expect, it } from "vitest";

import {
  OFFER_COUNT,
  isRandomType,
  lookup,
  rollOffers,
  skillTable,
  tierForType,
  type Die,
} from "./advancement-roll.ts";

const TABLE = Array.from({ length: 12 }, (_, i) => `S${i + 1}`);

/** A die that returns the given sequence, then repeats the last value. */
function scripted(...values: number[]): Die {
  let i = 0;
  return () => values[Math.min(i++, values.length - 1)]!;
}

describe("lookup", () => {
  it("puts 1-3 on the first die in the lower half of the table", () => {
    expect(lookup(TABLE, 1, 1).skill).toBe("S1");
    expect(lookup(TABLE, 3, 6).skill).toBe("S6");
  });

  it("puts 4-6 on the first die in the upper half", () => {
    expect(lookup(TABLE, 4, 1).skill).toBe("S7");
    expect(lookup(TABLE, 6, 6).skill).toBe("S12");
  });

  it("reports the dice and the row it resolved to", () => {
    expect(lookup(TABLE, 5, 3)).toEqual({ d1: 5, d2: 3, row: 9, skill: "S9" });
  });

  it("reaches every row of the table across all 36 die pairs", () => {
    const seen = new Set<string>();
    for (let d1 = 1; d1 <= 6; d1++) {
      for (let d2 = 1; d2 <= 6; d2++) seen.add(lookup(TABLE, d1, d2).skill);
    }
    expect(seen.size).toBe(12);
  });
});

describe("rollOffers", () => {
  it("offers two distinct skills", () => {
    const out = rollOffers(TABLE, [], scripted(1, 1, 1, 2));
    expect(out.offers).toHaveLength(OFFER_COUNT);
    expect(out.offers.map((o) => o.skill)).toEqual(["S1", "S2"]);
    expect(out.rerolls).toEqual([]);
  });

  it("re-rolls a skill the player already has and records why", () => {
    // First pair lands on S1 (owned), so it must roll again.
    const out = rollOffers(TABLE, ["S1"], scripted(1, 1, 1, 2, 1, 3));
    expect(out.offers.map((o) => o.skill)).toEqual(["S2", "S3"]);
    expect(out.rerolls).toHaveLength(1);
    expect(out.rerolls[0]).toMatchObject({ skill: "S1", reason: "owned" });
  });

  it("re-rolls when both offers would be the same skill", () => {
    const out = rollOffers(TABLE, [], scripted(1, 1, 1, 1, 1, 2));
    expect(out.offers.map((o) => o.skill)).toEqual(["S1", "S2"]);
    expect(out.rerolls[0]).toMatchObject({ skill: "S1", reason: "duplicate" });
  });

  it("never offers a skill the player owns", () => {
    const owned = TABLE.slice(0, 10);
    const out = rollOffers(TABLE, owned, scripted(1, 1));
    for (const o of out.offers) expect(owned).not.toContain(o.skill);
  });

  it("offers only what is left when the table is nearly exhausted", () => {
    const out = rollOffers(TABLE, TABLE.slice(0, 11), scripted(1, 1));
    expect(out.offers).toHaveLength(1);
    expect(out.offers[0]!.skill).toBe("S12");
  });

  it("offers nothing when the player already has the whole table", () => {
    const out = rollOffers(TABLE, TABLE, scripted(1, 1));
    expect(out.offers).toEqual([]);
  });

  it("terminates even when the dice keep landing on owned skills", () => {
    // A die stuck on an owned result would spin forever without the guard; the
    // fallback fills from what remains so the ceremony always completes.
    const out = rollOffers(TABLE, ["S1"], scripted(1, 1));
    expect(out.offers).toHaveLength(OFFER_COUNT);
    for (const o of out.offers) expect(o.skill).not.toBe("S1");
  });
});

describe("skillTable", () => {
  it("returns the full twelve-skill table for a real category", () => {
    const general = skillTable(["G"]);
    expect(general).toHaveLength(12);
    expect(general).toContain("Block");
    // Alphabetical, so addressing is stable across runs.
    expect([...general].sort((a, b) => a.localeCompare(b))).toEqual(general);
  });

  it("includes skills the player owns — duplicates are handled by re-rolling", () => {
    expect(skillTable(["G"])).toContain("Block");
  });

  it("merges categories when a position has more than one", () => {
    expect(skillTable(["G", "A"]).length).toBe(24);
  });
});

describe("type helpers", () => {
  it("knows which advancement types are rolled", () => {
    expect(isRandomType("random_primary")).toBe(true);
    expect(isRandomType("random_secondary")).toBe(true);
    expect(isRandomType("chosen_primary")).toBe(false);
    expect(isRandomType("characteristic")).toBe(false);
  });

  it("draws random secondaries from the secondary list", () => {
    expect(tierForType("random_secondary")).toBe("secondary");
    expect(tierForType("random_primary")).toBe("primary");
  });
});
