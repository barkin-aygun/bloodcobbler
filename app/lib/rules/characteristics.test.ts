import { describe, expect, it } from "vitest";

import { currentStatLine } from "./advancement";

const gain = (stat: string) => ({ kind: "characteristic", value: stat });
const skill = (name: string) => ({ kind: "skill", value: name });

describe("currentStatLine", () => {
  it("returns the printed value when nothing has moved it", () => {
    expect(currentStatLine("MA", 6, [], [])).toMatchObject({
      display: "6",
      base: "6",
      change: "none",
      steps: 0,
    });
    expect(currentStatLine("AG", "3+", [], [])).toMatchObject({
      display: "3+",
      change: "none",
    });
  });

  it("applies bought improvements", () => {
    expect(currentStatLine("MA", 6, [gain("MA")], [])).toMatchObject({
      display: "7",
      change: "improved",
      steps: 1,
    });
    // A lower AG target is BETTER, so an improvement counts down.
    expect(currentStatLine("AG", "3+", [gain("AG")], [])).toMatchObject({
      display: "2+",
      change: "improved",
      steps: 1,
    });
    // A higher AV target is better (armour is harder to break).
    expect(currentStatLine("AV", "8+", [gain("AV")], [])).toMatchObject({
      display: "9+",
      change: "improved",
    });
  });

  it("applies lasting-injury reductions the opposite way", () => {
    expect(currentStatLine("MA", 6, [], ["MA"])).toMatchObject({
      display: "5",
      change: "reduced",
      steps: 1,
    });
    expect(currentStatLine("AG", "3+", [], ["AG"])).toMatchObject({
      display: "4+",
      change: "reduced",
    });
    expect(currentStatLine("AV", "9+", [], ["AV"])).toMatchObject({
      display: "8+",
      change: "reduced",
    });
  });

  it("nets an improvement against a later injury", () => {
    // Gained +1 MA, then lost one to a Lasting Injury: back where they started,
    // and the sheet should say so rather than claiming both.
    expect(currentStatLine("MA", 6, [gain("MA")], ["MA"])).toMatchObject({
      display: "6",
      change: "none",
      steps: 0,
    });
  });

  it("ignores other stats' advancements and skills", () => {
    expect(
      currentStatLine("MA", 6, [gain("ST"), skill("Block"), skill("MA")], ["ST"]),
    ).toMatchObject({ display: "6", change: "none" });
  });

  it("clamps at the cap and the floor rather than throwing", () => {
    // Eight ST advancements cannot take a player past the cap of 8.
    const capped = currentStatLine("ST", 3, Array.from({ length: 9 }, () => gain("ST")), []);
    expect(capped?.display).toBe("8");
    // Nor can injuries take MA below 1.
    const floored = currentStatLine("MA", 2, [], ["MA", "MA", "MA", "MA"]);
    expect(floored?.display).toBe("1");
  });

  it("has nothing to show for a stat the roster does not give", () => {
    expect(currentStatLine("PA", null, [], [])).toBeNull();
    expect(currentStatLine("PA", "–", [], [])).toBeNull();
    expect(currentStatLine("PA", undefined, [], [])).toBeNull();
  });
});
