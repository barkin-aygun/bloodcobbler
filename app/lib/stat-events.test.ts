import { describe, it, expect } from "vitest";

import { STAT_EVENT_TYPES, playedInGame } from "~/lib/stat-events.ts";

describe("stat events", () => {
  it("defines the extended stat vocabulary", () => {
    expect(STAT_EVENT_TYPES).toContain("foul");
    expect(STAT_EVENT_TYPES).toContain("catch");
  });

  it("counts a game only for available, living players", () => {
    expect(playedInGame({ dead: false, missingGames: 0 })).toBe(true);
    expect(playedInGame({ dead: true, missingGames: 0 })).toBe(false);
    expect(playedInGame({ dead: false, missingGames: 1 })).toBe(false);
  });
});
