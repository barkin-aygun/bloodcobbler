import { describe, it, expect } from "vitest";

import { groupByDivision } from "~/lib/divisions.ts";

describe("groupByDivision", () => {
  const divisions = [
    { id: "d2", name: "B", sortOrder: 2 },
    { id: "d1", name: "A", sortOrder: 1 },
  ];
  const teams = [
    { id: "t1", divisionId: "d1" },
    { id: "t2", divisionId: "d2" },
    { id: "t3", divisionId: null },
  ];

  it("groups teams by division in sort order, unassigned last", () => {
    const groups = groupByDivision(teams, divisions);
    expect(groups.map((g) => g.division?.name ?? "—")).toEqual(["A", "B", "—"]);
    expect(groups[0]!.teams.map((t) => t.id)).toEqual(["t1"]);
    expect(groups[2]!.teams.map((t) => t.id)).toEqual(["t3"]);
  });

  it("omits the unassigned bucket when all teams are assigned", () => {
    const groups = groupByDivision(teams.slice(0, 2), divisions);
    expect(groups.some((g) => g.division === null)).toBe(false);
  });
});
