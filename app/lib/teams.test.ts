import { describe, it, expect } from "vitest";

import { getTeam } from "~/data/schema.ts";
import { computeCtv, countsTowardValue } from "~/lib/teams.ts";

/** A living, still-rostered player of the given cost. */
const alive = (baseCost: number, advancements: { valueGp: number }[] = []) => ({
  baseCost,
  advancements,
  dead: false,
  departed: false,
  firedAt: null,
});

describe("computeCtv", () => {
  it("sums player base costs, advancement value, and equipment", () => {
    const orc = getTeam("Orc")!;
    const lineman = orc.players.find((p) => p.position === "Lineman")!;

    const players = [
      alive(lineman.cost),
      alive(lineman.cost, [{ valueGp: 20_000 }]),
    ];
    const ctv = computeCtv(
      {
        teamDefName: "Orc",
        rerolls: 2,
        assistantCoaches: 1,
        cheerleaders: 0,
        apothecary: true,
      },
      players,
    );

    // 2 linemen + one +20k skill + 2 rerolls@rerollCost + 1 coach(10k) + apo(50k)
    const expected =
      lineman.cost * 2 +
      20_000 +
      2 * orc.reroll_cost +
      10_000 +
      50_000;
    expect(ctv).toBe(expected);
  });

  it("treats an unknown team as 0 re-roll cost", () => {
    const ctv = computeCtv(
      {
        teamDefName: "Not A Team",
        rerolls: 3,
        assistantCoaches: 0,
        cheerleaders: 0,
        apothecary: false,
      },
      [alive(50_000)],
    );
    expect(ctv).toBe(50_000); // reroll cost unknown -> contributes nothing
  });

  it("excludes dead, poached and fired players from a team's value", () => {
    const equipment = {
      teamDefName: "Not A Team",
      rerolls: 0,
      assistantCoaches: 0,
      cheerleaders: 0,
      apothecary: false,
    };
    // A dead player has left the pitch for good, a poached one has signed
    // elsewhere, and a fired one was let go; none can be fielded, so none is
    // part of what the team is worth. Their rows stay — a dead player is bound
    // for the graveyard, not for deletion, and a fired one for neither — so
    // this has to be a filter rather than a delete.
    const ctv = computeCtv(equipment, [
      alive(50_000),
      { baseCost: 90_000, advancements: [{ valueGp: 30_000 }], dead: true, departed: false, firedAt: null },
      { baseCost: 80_000, advancements: [], dead: false, departed: true, firedAt: null },
      { baseCost: 70_000, advancements: [{ valueGp: 40_000 }], dead: false, departed: false, firedAt: new Date("2026-08-20") },
    ]);
    expect(ctv).toBe(50_000);
  });
});

describe("countsTowardValue", () => {
  it("is true only for a living player still on the roster", () => {
    expect(countsTowardValue(alive(50_000))).toBe(true);
    expect(countsTowardValue({ ...alive(50_000), dead: true })).toBe(false);
    expect(countsTowardValue({ ...alive(50_000), departed: true })).toBe(false);
    expect(
      countsTowardValue({ ...alive(50_000), firedAt: new Date("2026-08-20") }),
    ).toBe(false);
  });
});
