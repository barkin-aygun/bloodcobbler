import { describe, expect, it } from "vitest";

import {
  LEAGUE_NAMES,
  PLAYER_NAMES,
  TEAM_NAMES,
  TOURNAMENT_NAMES,
  randomName,
  randomNames,
  resolveName,
  type NameKind,
} from "./names";

const LISTS = {
  player: PLAYER_NAMES,
  team: TEAM_NAMES,
  league: LEAGUE_NAMES,
  tournament: TOURNAMENT_NAMES,
} satisfies Record<NameKind, readonly string[]>;

describe("name lists", () => {
  it("are non-empty and free of duplicates", () => {
    for (const [kind, list] of Object.entries(LISTS)) {
      expect(list.length, kind).toBeGreaterThan(20);
      expect(new Set(list).size, `${kind} has duplicates`).toBe(list.length);
    }
  });
});

describe("randomName", () => {
  it("returns a member of the requested list", () => {
    for (const kind of Object.keys(LISTS) as NameKind[]) {
      expect(LISTS[kind]).toContain(randomName(kind));
    }
  });

  it("honours the RNG deterministically", () => {
    expect(randomName("team", { rng: () => 0 })).toBe(TEAM_NAMES[0]);
    // rng just under 1 selects the last element.
    expect(randomName("team", { rng: () => 0.999999 })).toBe(
      TEAM_NAMES[TEAM_NAMES.length - 1],
    );
  });

  it("avoids excluded names", () => {
    const first = TEAM_NAMES[0]!;
    const picked = randomName("team", { exclude: [first], rng: () => 0 });
    expect(picked).not.toBe(first);
  });
});

describe("randomNames", () => {
  it("returns the requested count, all distinct", () => {
    const names = randomNames("player", 11);
    expect(names).toHaveLength(11);
    expect(new Set(names).size).toBe(11);
  });
});

describe("resolveName (sticky placeholder rule)", () => {
  it("uses the shown default when the field is blank or cleared", () => {
    expect(resolveName("", "Da Skull Krunchers")).toBe("Da Skull Krunchers");
    expect(resolveName("   ", "Da Skull Krunchers")).toBe("Da Skull Krunchers");
    expect(resolveName(null, "Da Skull Krunchers")).toBe("Da Skull Krunchers");
    expect(resolveName(undefined, "Da Skull Krunchers")).toBe("Da Skull Krunchers");
  });

  it("uses the user's input when they typed something", () => {
    expect(resolveName("  My Team  ", "Da Skull Krunchers")).toBe("My Team");
  });
});
