import { describe, expect, it } from "vitest";

import {
  CHARACTERISTIC_VALUE,
  formatTarget,
  improveCharacteristic,
  isAtCap,
  isAtInjuryFloor,
  isEliteSkill,
  parseTarget,
  reduceCharacteristic,
  skillTierOf,
  skillValueGp,
  sppCost,
} from "./advancement";

describe("advancement SPP cost (BB2025)", () => {
  it("scales with the advancement number and type", () => {
    // First advancement (Experienced tier).
    expect(sppCost("random_primary", 1)).toBe(3);
    expect(sppCost("chosen_primary", 1)).toBe(6);
    expect(sppCost("random_secondary", 1)).toBe(10);
    expect(sppCost("chosen_secondary", 1)).toBe(14);
    expect(sppCost("characteristic", 1)).toBe(14);
    // Sixth advancement (Legend tier).
    expect(sppCost("random_primary", 6)).toBe(15);
    expect(sppCost("chosen_secondary", 6)).toBe(38);
  });

  it("reuses the Legend cost beyond the sixth advancement", () => {
    expect(sppCost("random_primary", 7)).toBe(15);
    expect(sppCost("characteristic", 99)).toBe(38);
  });
});

describe("advancement value (BB2025 Value Increase table)", () => {
  it("values primary vs secondary skills", () => {
    expect(skillValueGp("primary", false)).toBe(20_000);
    expect(skillValueGp("secondary", false)).toBe(40_000);
  });

  it("adds 10k for an Elite skill", () => {
    expect(skillValueGp("primary", true)).toBe(30_000);
    expect(isEliteSkill("Block")).toBe(true);
    expect(isEliteSkill("Dodge")).toBe(true);
    expect(isEliteSkill("Guard")).toBe(true);
    expect(isEliteSkill("Mighty Blow")).toBe(true);
    expect(isEliteSkill("Sprint")).toBe(false);
  });

  it("values each characteristic improvement", () => {
    expect(CHARACTERISTIC_VALUE).toEqual({
      AV: 10_000,
      MA: 20_000,
      PA: 20_000,
      AG: 30_000,
      ST: 60_000,
    });
  });

  it("maps advancement types to a skill tier", () => {
    expect(skillTierOf("random_primary")).toBe("primary");
    expect(skillTierOf("chosen_secondary")).toBe("secondary");
  });
});

describe("characteristic improvement", () => {
  it("raises MA/ST toward their caps and stops there", () => {
    expect(improveCharacteristic("MA", 6)).toBe(7);
    expect(isAtCap("MA", 9)).toBe(true);
    expect(() => improveCharacteristic("MA", 9)).toThrow();
    expect(() => improveCharacteristic("ST", 8)).toThrow();
  });

  it("lowers AG/PA targets toward 1+", () => {
    expect(improveCharacteristic("AG", 3)).toBe(2); // 3+ -> 2+
    expect(() => improveCharacteristic("AG", 1)).toThrow();
  });

  it("raises the AV target — 8+ becomes 9+ (confirmed vs printed rules)", () => {
    expect(improveCharacteristic("AV", 8)).toBe(9);
    expect(() => improveCharacteristic("AV", 11)).toThrow();
  });

  it("round-trips target formatting", () => {
    expect(parseTarget("3+")).toBe(3);
    expect(formatTarget(2)).toBe("2+");
  });
});

describe("characteristic reduction (injury — opposite of improvement)", () => {
  it("lowers MA/ST toward their floor of 1", () => {
    expect(reduceCharacteristic("MA", 6)).toBe(5);
    expect(reduceCharacteristic("ST", 3)).toBe(2);
    expect(isAtInjuryFloor("MA", 1)).toBe(true);
    expect(() => reduceCharacteristic("MA", 1)).toThrow();
  });

  it("raises AG/PA targets (harder) toward the worst of 6+", () => {
    expect(reduceCharacteristic("AG", 3)).toBe(4); // 3+ -> 4+
    expect(reduceCharacteristic("PA", 4)).toBe(5); // 4+ -> 5+
    expect(() => reduceCharacteristic("AG", 6)).toThrow();
  });

  it("lowers the AV target (armour easier to break) — 8+ becomes 7+", () => {
    expect(reduceCharacteristic("AV", 8)).toBe(7);
    expect(() => reduceCharacteristic("AV", 3)).toThrow();
  });
});
