import { describe, it, expect } from "vitest";

import { getPositionDef } from "~/lib/rosters.ts";
import { availableSkills, skillsInCategories } from "~/lib/skills.ts";

describe("availableSkills (Orc Blitzer: primary G,S / secondary A,D)", () => {
  // Starting skills: Block, Break Tackle.
  const blitzer = getPositionDef("Orc", "Blitzer")!;
  const access = {
    primary: blitzer.primary,
    secondary: blitzer.secondary,
    owned: blitzer.skills,
  };

  it("offers General + Strength skills for a primary advancement", () => {
    const primary = availableSkills(access, "primary");
    expect(primary).toContain("Guard"); // Strength
    expect(primary).toContain("Mighty Blow"); // Strength
    expect(primary).toContain("Dauntless"); // General
  });

  it("excludes skills the player already has", () => {
    const primary = availableSkills(access, "primary");
    expect(primary).not.toContain("Block"); // starting skill
    expect(primary).not.toContain("Break Tackle"); // starting skill
  });

  it("keeps primary and secondary categories distinct", () => {
    const primary = availableSkills(access, "primary");
    const secondary = availableSkills(access, "secondary");
    // Dodge is Agility → secondary for a Blitzer, not primary.
    expect(secondary).toContain("Dodge");
    expect(primary).not.toContain("Dodge");
  });

  it("returns nothing for unknown category codes", () => {
    expect(skillsInCategories(["Z"], [])).toEqual([]);
  });
});
