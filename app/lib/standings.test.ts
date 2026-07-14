import { describe, it, expect } from "vitest";

import {
  computeStandings,
  standingForTeam,
  totalPlayed,
  type StandingMatchRef,
} from "~/lib/standings.ts";

function committed(
  home: string,
  away: string,
  hs: number,
  as: number,
): StandingMatchRef {
  return { homeTeamId: home, awayTeamId: away, homeScore: hs, awayScore: as, state: "committed" };
}

describe("computeStandings", () => {
  it("lists every team, zeroed, when there are no counted games", () => {
    const rows = computeStandings(["a", "b", "c"], []);
    expect(rows).toHaveLength(3);
    expect(totalPlayed(rows)).toBe(0);
    expect(rows.every((r) => r.points === 0 && r.played === 0)).toBe(true);
  });

  it("only counts committed matches with scores", () => {
    const rows = computeStandings(["a", "b"], [
      { homeTeamId: "a", awayTeamId: "b", homeScore: null, awayScore: null, state: "awaiting_confirm" },
      { homeTeamId: "a", awayTeamId: "b", homeScore: 2, awayScore: 0, state: "reported" },
    ]);
    expect(totalPlayed(rows)).toBe(0);
  });

  it("awards 3 for a win, 1 each for a draw, and ranks the table", () => {
    const rows = computeStandings(["a", "b", "c"], [
      committed("a", "b", 2, 1), // a win
      committed("b", "c", 1, 1), // draw
      committed("a", "c", 3, 0), // a win
    ]);
    const a = standingForTeam(rows, "a")!;
    const b = standingForTeam(rows, "b")!;
    const c = standingForTeam(rows, "c")!;
    expect(a.points).toBe(6);
    expect(a.won).toBe(2);
    expect(a.rank).toBe(1);
    expect(b.points).toBe(1);
    expect(c.points).toBe(1);
    // b and c both on 1 point; b has TD diff -1 (2 for, 3 against)? recount:
    // b: vs a 1-2 (lose), vs c 1-1 (draw) => for 2, against 3, diff -1
    // c: vs b 1-1, vs a 0-3 => for 1, against 4, diff -3 => b ranks above c
    expect(b.rank).toBe(2);
    expect(c.rank).toBe(3);
  });

  it("ignores matches referencing teams outside the table", () => {
    const rows = computeStandings(["a"], [committed("a", "x", 1, 0)]);
    expect(totalPlayed(rows)).toBe(0);
  });
});
