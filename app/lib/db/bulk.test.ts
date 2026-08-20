import { describe, expect, it } from "vitest";

import {
  D1_MAX_BOUND_PARAMS,
  chunkRows,
  insertGroups,
  rowsPerStatement,
} from "~/lib/db/bulk.ts";
import { matchEvents, players } from "~/lib/db/schema.ts";

describe("rowsPerStatement", () => {
  it("fits as many whole rows as the cap allows", () => {
    expect(rowsPerStatement(10)).toBe(10);
    expect(rowsPerStatement(13)).toBe(7); // 7*13 = 91, 8*13 = 104 > 100
    expect(rowsPerStatement(100)).toBe(1);
  });

  it("never returns zero, however wide the row", () => {
    expect(rowsPerStatement(101)).toBe(1);
    expect(rowsPerStatement(0)).toBe(1);
    expect(rowsPerStatement(-5)).toBe(1);
  });
});

describe("chunkRows", () => {
  it("splits into groups of at most size, keeping order", () => {
    expect(chunkRows([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });

  it("returns nothing for no rows", () => {
    expect(chunkRows([], 5)).toEqual([]);
  });

  it("keeps a short list in one group", () => {
    expect(chunkRows([1, 2], 5)).toEqual([[1, 2]]);
  });

  it("cannot be made to loop on a zero size", () => {
    expect(chunkRows([1, 2], 0)).toEqual([[1], [2]]);
  });
});

describe("insertGroups", () => {
  // The regression this module exists for: a full squad used to go in one
  // statement and blew D1's parameter cap.
  it("splits a full eleven-a-side squad into statements D1 will accept", () => {
    const squad = Array.from({ length: 16 }, (_, i) => ({ n: i }));
    const groups = insertGroups(players, squad);
    expect(groups.flat()).toHaveLength(16);
    const columns = 17; // see players in schema.ts
    for (const g of groups) {
      expect(g.length * columns).toBeLessThanOrEqual(D1_MAX_BOUND_PARAMS);
    }
  });

  it("splits a match's events the same way", () => {
    const evts = Array.from({ length: 40 }, (_, i) => ({ n: i }));
    const groups = insertGroups(matchEvents, evts);
    expect(groups.flat()).toHaveLength(40);
    expect(groups.length).toBeGreaterThan(1);
  });

  it("gives an empty insert nothing to do", () => {
    expect(insertGroups(players, [])).toEqual([]);
  });
});
