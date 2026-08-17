import { describe, expect, it } from "vitest";

import { FUMBBL_TEAMS } from "~/data/fumbbl/index.ts";
import { getTeam } from "~/data/schema.ts";
import { toEngineTeamDef } from "~/lib/rosters.ts";
import { buildRegistration } from "~/lib/registration.ts";
import {
  matchPosition,
  normalizeSkill,
  parseInjuries,
  skillTierFor,
  toRegistration,
} from "~/lib/fumbbl.ts";

describe("normalizeSkill", () => {
  it("passes through a name our data already uses", () => {
    expect(normalizeSkill("Block")).toBe("Block");
  });

  it("reconciles spacing differences", () => {
    expect(normalizeSkill("Side Step")).toBe("Sidestep");
  });

  it("returns null for a skill we do not know", () => {
    expect(normalizeSkill("Bribe The Ref")).toBeNull();
  });
});

describe("matchPosition", () => {
  const orc = getTeam("Orc")!;
  const darkElf = getTeam("Dark Elf")!;
  const chaosDwarf = getTeam("Chaos Dwarf")!;
  const tombKings = getTeam("Tomb Kings")!;
  const amazon = getTeam("Amazon")!;

  it("matches our own type name exactly", () => {
    expect(matchPosition(chaosDwarf, "Hobgoblin Lineman")?.name).toBe("Hobgoblin Lineman");
  });

  it("strips the role FUMBBL appends to a type name", () => {
    expect(matchPosition(chaosDwarf, "Bull Centaur Blitzer")?.name).toBe("Bull Centaur");
    expect(matchPosition(amazon, "Piranha Warrior Blitzer")?.name).toBe("Piranha Warrior");
  });

  it("treats a gendered role as the same role", () => {
    expect(matchPosition(amazon, "Eagle Warrior Linewoman")?.name).toBe("Eagle Warrior");
  });

  it("falls back to the role label when the qualifier is unknown", () => {
    expect(matchPosition(tombKings, "Anointed Blitzer")?.name).toBe("Tomb Kings Blitzer");
    expect(matchPosition(tombKings, "Anointed Thrower")?.name).toBe("Tomb Kings Thrower");
  });

  it("picks the closest candidate when a role is ambiguous", () => {
    // Dark Elf rosters two Blitzers: the plain one and the Witch Elf.
    expect(matchPosition(darkElf, "Blitzer")?.name).toBe("Dark Elf Blitzer");
    expect(matchPosition(darkElf, "Witch Elf")?.name).toBe("Witch Elf");
  });

  it("matches on a shared word when FUMBBL drops the qualifier", () => {
    expect(matchPosition(darkElf, "Assassin")?.name).toBe("Dark Elf Assassin");
  });

  it("returns null for a position the roster has nothing like", () => {
    expect(matchPosition(orc, "Zoat Bodyguard")).toBeNull();
    expect(matchPosition(orc, "")).toBeNull();
  });
});

describe("parseInjuries", () => {
  it("reads an empty code as a fit player", () => {
    expect(parseInjuries("")).toEqual({
      niggling: 0,
      missingGames: 0,
      characteristicReductions: [],
      dead: false,
    });
  });

  it("counts niggles", () => {
    expect(parseInjuries("n,n").niggling).toBe(2);
  });

  it("reads a characteristic bust and a missed game together", () => {
    const out = parseInjuries("-ma,m");
    expect(out.characteristicReductions).toEqual(["MA"]);
    expect(out.missingGames).toBe(1);
  });

  it("reads a dead player", () => {
    expect(parseInjuries("d").dead).toBe(true);
  });

  it("ignores codes it does not recognise", () => {
    expect(parseInjuries("-zz,?").characteristicReductions).toEqual([]);
  });
});

describe("skillTierFor", () => {
  it("classifies a skill in the position's primary categories as primary", () => {
    const blocker = getTeam("Chaos Dwarf")!.players.find(
      (p) => p.name === "Chaos Dwarf Blocker",
    )!;
    // Guard is a Strength skill, and Strength is primary for a Blocker.
    expect(skillTierFor(blocker, "Guard")).toBe("primary");
  });

  it("treats anything outside both lists as secondary", () => {
    const lineman = getTeam("Chaos Dwarf")!.players.find(
      (p) => p.name === "Hobgoblin Lineman",
    )!;
    expect(skillTierFor(lineman, "Not A Real Skill")).toBe("secondary");
  });
});

describe("the vendored FUMBBL squads", () => {
  it("ships eight teams with distinct races", () => {
    expect(FUMBBL_TEAMS).toHaveLength(8);
    const races = FUMBBL_TEAMS.map((t) => t.roster.name);
    expect(new Set(races).size).toBe(8);
  });

  it("every race resolves to a BB2025 team definition", () => {
    for (const t of FUMBBL_TEAMS) {
      expect(getTeam(t.roster.name), t.roster.name).toBeTruthy();
    }
  });

  it("every player maps onto a position and a known skill", () => {
    for (const t of FUMBBL_TEAMS) {
      const def = getTeam(t.roster.name)!;
      const converted = toRegistration(t, def);
      expect(converted.unresolved, `${t.roster.name}: ${converted.unresolved}`).toEqual([]);
    }
  });

  it("imports cleanly through the coach-facing registration path", () => {
    for (const t of FUMBBL_TEAMS) {
      const def = getTeam(t.roster.name)!;
      const converted = toRegistration(t, def);
      const result = buildRegistration(toEngineTeamDef(def), converted.registration);
      expect(result.errors, `${t.name}: ${result.errors.join("; ")}`).toEqual([]);
      expect(result.ok).toBe(true);
      expect(result.players.length).toBeGreaterThanOrEqual(11);
    }
  });

  it("keeps every earned skill the FUMBBL squad had", () => {
    for (const t of FUMBBL_TEAMS) {
      const def = getTeam(t.roster.name)!;
      const converted = toRegistration(t, def);
      // Released players legitimately take their skills with them, so compare
      // against the squad that survived BB2025's limits.
      const kept = new Set(converted.registration.players.map((p) => p.name));
      const wanted = t.players
        .filter((p) => kept.has(p.name.trim()))
        .flatMap((p) => p.skills.map((s) => normalizeSkill(s)));
      const got = converted.registration.players.flatMap((p) =>
        (p.advancements ?? []).map((a) => a.value),
      );
      for (const skill of wanted) {
        expect(got, `${t.roster.name} lost ${skill}`).toContain(skill);
      }
    }
  });

  it("reports every roster change BB2025 forced, and forces none silently", () => {
    for (const t of FUMBBL_TEAMS) {
      const def = getTeam(t.roster.name)!;
      const converted = toRegistration(t, def);
      const shrank = converted.registration.players.length !== t.players.length;
      if (shrank) {
        expect(converted.adjustments.length, t.roster.name).toBeGreaterThan(0);
      }
      for (const note of converted.adjustments) expect(note).toMatch(/\w/);
    }
  });

  it("produces a believable CTV for every squad", () => {
    for (const t of FUMBBL_TEAMS) {
      const def = getTeam(t.roster.name)!;
      const result = buildRegistration(
        toEngineTeamDef(def),
        toRegistration(t, def).registration,
      );
      expect(result.ctv).toBeGreaterThan(500_000);
      expect(result.ctv).toBeLessThan(2_500_000);
    }
  });
});
