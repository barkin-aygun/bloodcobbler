/**
 * Cross-checks the rules engine against the machine-readable BB2025 advancement
 * tables in app/data/bloodygit/advancement_tables.json. The JSON is the source
 * of truth; this test fails loudly if the engine and the data ever drift apart.
 */
import { describe, expect, it } from "vitest";

import { ADVANCEMENT_TABLES, getTeam } from "../../data/schema";
import { toEngineTeamDef } from "../rosters";
import { isBigGuy } from "./roster";
import {
  ADVANCEMENT_RANKS,
  CHARACTERISTIC_RULES,
  CHARACTERISTIC_VALUE,
  ELITE_SKILLS,
  ELITE_SKILL_VALUE,
  skillValueGp,
  sppCost,
} from "./advancement";
import {
  CASUALTY_EFFECTS,
  CASUALTY_TABLE,
  LASTING_INJURY_TABLE,
  type CasualtyResult,
} from "./injury";
import { SPP_AWARDS } from "./spp";
import type { AdvancementType, Characteristic } from "./types";

const T = ADVANCEMENT_TABLES;

describe("engine matches advancement_tables.json", () => {
  it("SPP awards match", () => {
    expect(SPP_AWARDS).toEqual(T.spp_awards);
  });

  it("advancement ranks match", () => {
    expect(ADVANCEMENT_RANKS).toEqual(T.advancement_ranks);
  });

  it("SPP cost per type and advancement number match", () => {
    const types: AdvancementType[] = [
      "random_primary",
      "chosen_primary",
      "random_secondary",
      "chosen_secondary",
      "characteristic",
    ];
    for (const type of types) {
      for (let n = 1; n <= 6; n++) {
        expect(sppCost(type, n), `${type} #${n}`).toBe(T.spp_cost[type][n - 1]);
      }
      // Beyond the sixth reuses the Legend (6th) cost.
      expect(sppCost(type, 7)).toBe(T.spp_cost[type][5]);
    }
  });

  it("skill and characteristic value increases match", () => {
    expect(skillValueGp("primary", false)).toBe(T.value_increase.primary_skill);
    expect(skillValueGp("secondary", false)).toBe(
      T.value_increase.secondary_skill,
    );
    expect(ELITE_SKILL_VALUE).toBe(T.value_increase.elite_skill_bonus);
    expect(CHARACTERISTIC_VALUE).toEqual(T.value_increase.characteristic);
  });

  it("elite skills match", () => {
    expect([...ELITE_SKILLS]).toEqual(T.elite_skills);
  });

  it("characteristic caps, floors and directions match", () => {
    for (const stat of ["MA", "ST", "AG", "PA", "AV"] as Characteristic[]) {
      expect(CHARACTERISTIC_RULES[stat], stat).toEqual(
        T.characteristic_caps[stat],
      );
    }
  });

  it("the D16 casualty table matches", () => {
    const fromJson = T.injury.casualty_table.map((r) => ({
      min: r.range[0],
      max: r.range[1],
      result: r.result,
    }));
    expect([...CASUALTY_TABLE]).toEqual(fromJson);
  });

  it("casualty effects match", () => {
    for (const [result, eff] of Object.entries(T.injury.casualty_effects)) {
      const engine = CASUALTY_EFFECTS[result as CasualtyResult];
      expect(engine, result).toEqual({
        missGames: eff.miss_games,
        niggling: eff.niggling,
        characteristicLoss: eff.characteristic_loss,
        dead: eff.dead,
      });
    }
  });

  it("the D6 lasting injury sub-table matches", () => {
    const fromJson = T.injury.lasting_injury_table.map((r) => ({
      min: r.range[0],
      max: r.range[1],
      characteristic: r.characteristic,
    }));
    expect([...LASTING_INJURY_TABLE]).toEqual(fromJson);
  });
});

/**
 * The Big Guy cap is a team-level number in the vendored roster data. It was
 * being dropped on the floor: the zod schema did not list it, so it never
 * reached the engine and three rosters could field more Big Guys than BB2025
 * allows. These tests fail if it ever stops being parsed or enforced.
 */
describe("big_guy_limit reaches the engine", () => {
  const CAPPED = ["Chaos Renegade", "Old World Alliance", "Underworld Denizens"];

  it("is parsed off the rosters that state one", () => {
    for (const name of CAPPED) {
      const team = getTeam(name);
      expect(team, name).toBeDefined();
      expect(team!.big_guy_limit, name).toBeGreaterThan(0);
    }
  });

  it("actually bites: each capped roster lists more Big Guy slots than it allows", () => {
    for (const name of CAPPED) {
      const team = getTeam(name)!;
      const slots = team.players
        .filter((p) => isBigGuy({ position: p.position, name: p.name, cost: p.cost, qty_max: p.qty_max, keywords: p.keywords }))
        .reduce((sum, p) => sum + p.qty_max, 0);
      expect(slots, name).toBeGreaterThan(team.big_guy_limit!);
    }
  });

  it("survives the trip into the engine's TeamDef", () => {
    const def = toEngineTeamDef(getTeam("Chaos Renegade")!);
    expect(def.bigGuyLimit).toBe(getTeam("Chaos Renegade")!.big_guy_limit);
  });

  it("leaves uncapped rosters undefined rather than zero", () => {
    expect(toEngineTeamDef(getTeam("Orc")!).bigGuyLimit).toBeUndefined();
  });
});
