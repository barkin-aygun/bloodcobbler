import { describe, expect, it } from "vitest";

import {
  eligibleForCeremony,
  selectCeremonyPlayer,
  tierForRoute,
} from "~/lib/sevens-ceremony.ts";

const p = (
  id: string,
  over: Partial<{
    dead: boolean;
    departed: boolean;
    firedAt: Date | null;
    killedThisGame: boolean;
  }> = {},
) => ({
  id,
  dead: false,
  departed: false,
  firedAt: null as Date | null,
  killedThisGame: false,
  ...over,
});

describe("eligibleForCeremony", () => {
  it("excludes the dead, the poached, the fired, and anyone killed in this very game", () => {
    const out = eligibleForCeremony([
      p("fit"),
      p("dead", { dead: true }),
      p("poached", { departed: true }),
      p("fired", { firedAt: new Date("2026-08-20") }),
      p("killed-here", { killedThisGame: true }),
    ]);
    expect(out.map((x) => x.id)).toEqual(["fit"]);
  });
});

describe("tierForRoute", () => {
  it("gives the coach's pick a primary skill and a random player a secondary", () => {
    expect(tierForRoute("chosen_player")).toBe("primary");
    expect(tierForRoute("random_player")).toBe("secondary");
  });
});

describe("selectCeremonyPlayer", () => {
  const squad = [p("a"), p("b"), p("c"), p("dead", { dead: true })];

  it("picks the named player on the coach's route", () => {
    const r = selectCeremonyPlayer(squad, "chosen_player", "b");
    expect("selection" in r && r.selection.player.id).toBe("b");
  });

  it("refuses a named player who cannot advance", () => {
    expect(selectCeremonyPlayer(squad, "chosen_player", "dead")).toEqual({
      error: "That player cannot advance from this game.",
    });
    expect(selectCeremonyPlayer(squad, "chosen_player", null)).toEqual({
      error: "Pick the player who advances.",
    });
  });

  it("draws from the eligible field only, on the random route", () => {
    // Index 2 of the eligible three — the dead player is not in the draw at all.
    const r = selectCeremonyPlayer(squad, "random_player", null, () => 2);
    expect("selection" in r && r.selection.player.id).toBe("c");
    expect("selection" in r && r.selection.candidates.map((c) => c.id)).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  it("records the field it drew from, so a random pick can be audited", () => {
    const r = selectCeremonyPlayer(squad, "random_player", null, () => 0);
    expect("selection" in r && r.selection.candidates).toHaveLength(3);
  });

  it("reports when nobody can advance", () => {
    expect(
      selectCeremonyPlayer([p("x", { dead: true })], "random_player", null),
    ).toEqual({ error: "No player on this team is eligible to advance." });
  });
});
