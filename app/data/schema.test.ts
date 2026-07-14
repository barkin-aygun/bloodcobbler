import { describe, expect, it } from "vitest";

import { TEAMS, getTeam, SKILLS, STAR_PLAYERS, listTeamNames } from "./schema";

describe("vendored reference data", () => {
  it("loads all 31 BB2025 teams", () => {
    expect(TEAMS.length).toBe(31);
    expect(listTeamNames()).toContain("Orc");
    expect(listTeamNames()).toContain("Wood Elf");
  });

  it("every team has at least 11 purchasable player slots available", () => {
    for (const team of TEAMS) {
      const maxPlayers = team.players.reduce((n, p) => n + p.qty_max, 0);
      expect(maxPlayers, `${team.name} cannot field 11`).toBeGreaterThanOrEqual(11);
    }
  });

  it("exposes structured player data (Amazon Blitzer)", () => {
    const amazon = getTeam("Amazon");
    expect(amazon).toBeDefined();
    const blitzer = amazon!.players.find((p) => p.position === "Blitzer");
    expect(blitzer).toBeDefined();
    expect(blitzer!.cost).toBeGreaterThan(0);
    expect(blitzer!.primary.length).toBeGreaterThan(0);
  });

  it("loads the skills dictionary and star players", () => {
    expect(Object.keys(SKILLS).length).toBeGreaterThan(50);
    expect(SKILLS["Block"]).toBeDefined();
    expect(STAR_PLAYERS.length).toBeGreaterThan(10);
  });
});
