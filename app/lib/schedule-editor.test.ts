import { describe, it, expect } from "vitest";

import { scheduleByRound } from "~/lib/schedule-editor.ts";

describe("scheduleByRound", () => {
  const teams = ["a", "b", "c", "d", "e"];
  const fixtures = [
    { round: 1, homeTeamId: "a", awayTeamId: "b" },
    { round: 1, homeTeamId: "c", awayTeamId: "d" }, // e byes round 1
    { round: 2, homeTeamId: "a", awayTeamId: "c" },
    { round: null, homeTeamId: "b", awayTeamId: "e" }, // unscheduled
  ];

  it("groups by round (unscheduled last) and finds byes", () => {
    const groups = scheduleByRound(fixtures, teams);
    expect(groups.map((g) => g.round)).toEqual([1, 2, null]);
    expect(groups[0]!.byeTeamIds).toEqual(["e"]);
    // round 2 has a/c playing → b, d, e on byes
    expect(groups[1]!.byeTeamIds.sort()).toEqual(["b", "d", "e"]);
    // unscheduled bucket reports no byes
    expect(groups[2]!.byeTeamIds).toEqual([]);
  });
});
