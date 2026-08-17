import { describe, expect, it } from "vitest";

import {
  balanceFor,
  computeLadder,
  fieldingCheck,
  fieldingCheckFor,
  formatRecord,
  ladderRowFor,
  laddersByStyle,
  matchup,
  opponentsByCloseness,
  type LadderMatchRef,
  type LadderTeamRef,
} from "./eternal.ts";
import { SEVENS } from "~/lib/rules/index.ts";

/** A committed result helper: home `hs` – away `as`. */
function game(
  homeTeamId: string,
  awayTeamId: string,
  hs: number,
  as: number,
  state: LadderMatchRef["state"] = "committed",
): LadderMatchRef {
  return { homeTeamId, awayTeamId, homeScore: hs, awayScore: as, state };
}

function team(id: string, ctv = 1_000_000, retired = false): LadderTeamRef {
  return { id, ctv, retired };
}

/** N games where `id` beats `foe`, to push a team past the provisional bar. */
function wins(id: string, foe: string, n: number): LadderMatchRef[] {
  return Array.from({ length: n }, () => game(id, foe, 2, 0));
}

describe("computeLadder", () => {
  it("counts only committed matches with scores", () => {
    const rows = computeLadder(
      [team("a"), team("b")],
      [
        game("a", "b", 3, 1),
        game("a", "b", 5, 0, "awaiting_confirm"),
        { ...game("a", "b", 0, 0), homeScore: null, awayScore: null },
      ],
      1,
    );
    const a = ladderRowFor(rows, "a")!;
    expect(a.played).toBe(1);
    expect(a.won).toBe(1);
    expect(a.touchdownsFor).toBe(3);
    expect(a.touchdownsAgainst).toBe(1);
    expect(a.points).toBe(3);
  });

  it("ranks by points per game, not total points", () => {
    // `grinder` plays 10 and wins 5 (1.5 ppg); `sharp` plays 5 and wins 4 (2.6 ppg).
    // A cumulative table would put `grinder` first on 15 points vs 12.
    const matches: LadderMatchRef[] = [
      ...wins("grinder", "fodder", 5),
      ...Array.from({ length: 5 }, () => game("grinder", "fodder", 0, 2)),
      ...wins("sharp", "fodder", 4),
      game("sharp", "fodder", 0, 1),
    ];
    const rows = computeLadder(
      [team("grinder"), team("sharp"), team("fodder")],
      matches,
      5,
    );
    const grinder = ladderRowFor(rows, "grinder")!;
    const sharp = ladderRowFor(rows, "sharp")!;
    expect(grinder.points).toBeGreaterThan(sharp.points);
    expect(sharp.rank).toBe(1);
    expect(grinder.rank).toBe(2);
  });

  it("leaves teams under the minimum games provisional and unranked", () => {
    const rows = computeLadder([team("a"), team("b")], [game("a", "b", 2, 0)], 5);
    const a = ladderRowFor(rows, "a")!;
    expect(a.played).toBe(1);
    expect(a.provisional).toBe(true);
    expect(a.rank).toBeNull();
  });

  it("sorts ranked teams above provisional ones regardless of rate", () => {
    // `rookie` is unbeaten in 1 game (3.0 ppg) but must sit below ranked `vet`.
    const matches = [...wins("vet", "foil", 5), game("rookie", "foil", 4, 0)];
    const rows = computeLadder(
      [team("rookie"), team("vet"), team("foil")],
      matches,
      5,
    );
    expect(rows[0]!.teamId).toBe("vet");
    expect(rows[0]!.rank).toBe(1);
    expect(ladderRowFor(rows, "rookie")!.rank).toBeNull();
  });

  it("drops retired teams below active ones but keeps their record", () => {
    const matches = [...wins("ghost", "foil", 5), ...wins("live", "foil", 5)];
    const rows = computeLadder(
      [team("ghost", 1_000_000, true), team("live"), team("foil")],
      matches,
      5,
    );
    const ghost = ladderRowFor(rows, "ghost")!;
    expect(ghost.played).toBe(5);
    expect(ghost.won).toBe(5);
    expect(ghost.rank).toBeNull();
    expect(rows.indexOf(ghost)).toBeGreaterThan(
      rows.indexOf(ladderRowFor(rows, "live")!),
    );
  });

  it("gives every listed team a row and ignores outside matches", () => {
    const rows = computeLadder([team("a")], [game("x", "y", 1, 0)], 1);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.played).toBe(0);
    expect(rows[0]!.pointsPerGame).toBe(0);
  });

  it("records draws for both sides", () => {
    const rows = computeLadder([team("a"), team("b")], [game("a", "b", 1, 1)], 1);
    for (const id of ["a", "b"]) {
      const r = ladderRowFor(rows, id)!;
      expect(r.drawn).toBe(1);
      expect(r.points).toBe(1);
      expect(r.winRate).toBe(0);
    }
  });

  it("carries CTV through onto the row", () => {
    const rows = computeLadder([team("a", 1_450_000)], [], 1);
    expect(rows[0]!.ctv).toBe(1_450_000);
  });
});

describe("formatRecord", () => {
  it("renders W-D-L", () => {
    expect(formatRecord({ won: 7, drawn: 2, lost: 3 })).toBe("7-2-3");
  });
});

describe("matchup", () => {
  it("awards the CTV gap to the lower-value side as petty cash", () => {
    const m = matchup(1_200_000, 1_450_000);
    expect(m.underdog).toBe("home");
    expect(m.gap).toBe(250_000);
    expect(m.pettyCash).toBe(250_000);
  });

  it("has no underdog when CTVs are equal", () => {
    const m = matchup(1_000_000, 1_000_000);
    expect(m.underdog).toBeNull();
    expect(m.pettyCash).toBe(0);
    expect(m.balance).toBe("even");
  });

  it("is symmetric about which side is stronger", () => {
    const a = matchup(1_500_000, 1_100_000);
    const b = matchup(1_100_000, 1_500_000);
    expect(a.underdog).toBe("away");
    expect(b.underdog).toBe("home");
    expect(a.gap).toBe(b.gap);
    expect(a.balance).toBe(b.balance);
  });

  it("bands the gap for coach-facing guidance", () => {
    expect(balanceFor(0)).toBe("even");
    expect(balanceFor(50_000)).toBe("even");
    expect(balanceFor(50_001)).toBe("slight");
    expect(balanceFor(150_000)).toBe("slight");
    expect(balanceFor(200_000)).toBe("underdog");
    expect(balanceFor(300_001)).toBe("mismatch");
    // Direction never changes the band.
    expect(balanceFor(-400_000)).toBe("mismatch");
  });
});

describe("opponentsByCloseness", () => {
  const me = team("me", 1_300_000);

  it("orders candidates by CTV proximity and excludes self", () => {
    const out = opponentsByCloseness(me, [
      team("far", 1_900_000),
      team("me", 1_300_000),
      team("near", 1_320_000),
      team("mid", 1_500_000),
    ]);
    expect(out.map((o) => o.id)).toEqual(["near", "mid", "far"]);
    expect(out[0]!.gap).toBe(20_000);
    expect(out[0]!.balance).toBe("even");
  });

  it("excludes retired teams", () => {
    const out = opponentsByCloseness(me, [
      team("gone", 1_300_000, true),
      team("here", 1_400_000),
    ]);
    expect(out.map((o) => o.id)).toEqual(["here"]);
  });
});

describe("fieldingCheck", () => {
  const fit = { dead: false, missingGames: 0 };

  it("counts only players fit to take the pitch", () => {
    const check = fieldingCheck([
      ...Array.from({ length: 10 }, () => ({ ...fit })),
      { dead: true, missingGames: 0 },
      { dead: false, missingGames: 1 },
    ]);
    expect(check.available).toBe(10);
    expect(check.ok).toBe(false);
    expect(check.journeymenNeeded).toBe(1);
  });

  it("is satisfied at eleven and never asks for negative journeymen", () => {
    const check = fieldingCheck(Array.from({ length: 14 }, () => ({ ...fit })));
    expect(check.ok).toBe(true);
    expect(check.journeymenNeeded).toBe(0);
  });

  it("needs only seven at Sevens", () => {
    const seven = Array.from({ length: 7 }, () => ({ ...fit }));
    expect(fieldingCheck(seven, SEVENS).ok).toBe(true);
    expect(fieldingCheck(seven, SEVENS).journeymenNeeded).toBe(0);
    // The same squad is four short of an eleven-a-side game.
    expect(fieldingCheck(seven).ok).toBe(false);
    expect(fieldingCheck(seven).journeymenNeeded).toBe(4);
  });

  it("resolves the threshold from a team's style", () => {
    const six = Array.from({ length: 6 }, () => ({ ...fit }));
    expect(fieldingCheckFor(six, "sevens").journeymenNeeded).toBe(1);
    expect(fieldingCheckFor(six, "elevens").journeymenNeeded).toBe(5);
    expect(fieldingCheckFor(six, null).journeymenNeeded).toBe(5);
  });
});

describe("team styles on the ladder", () => {
  const sevens = (id: string, ctv = 600_000): LadderTeamRef => ({
    id,
    ctv,
    style: "sevens",
  });

  it("ranks each style among its own", () => {
    const ladders = laddersByStyle(
      [team("a"), team("b"), sevens("s1"), sevens("s2")],
      [...wins("a", "b", 5), ...wins("s1", "s2", 5)],
    );
    expect(ladders.elevens.map((r) => r.teamId)).toEqual(["a", "b"]);
    expect(ladders.sevens.map((r) => r.teamId)).toEqual(["s1", "s2"]);
    // Each style's leader is 1st in its OWN ladder, not ranked against the other.
    expect(ladders.elevens[0].rank).toBe(1);
    expect(ladders.sevens[0].rank).toBe(1);
  });

  it("treats a team with no recorded style as eleven-a-side", () => {
    const ladders = laddersByStyle([team("legacy")], []);
    expect(ladders.elevens.map((r) => r.teamId)).toEqual(["legacy"]);
    expect(ladders.sevens).toEqual([]);
  });

  it("never offers a cross-style opponent", () => {
    const out = opponentsByCloseness(sevens("mine", 600_000), [
      // Closest by CTV, but an eleven-a-side team: an impossible game.
      team("elevens-neighbour", 610_000),
      sevens("further-but-playable", 800_000),
    ]);
    expect(out.map((o) => o.id)).toEqual(["further-but-playable"]);
  });
});
