import { describe, expect, it } from "vitest";

import {
  duplicateNumbers,
  nextPlayerNumber,
  playerLabel,
  playerName,
  sequentialNumbers,
} from "./players.ts";

describe("playerName", () => {
  it("prefers the given name", () => {
    expect(playerName({ name: "Grimgutz", positionName: "Blitzer" })).toBe("Grimgutz");
  });

  it("falls back to the position when unnamed", () => {
    expect(playerName({ name: null, positionName: "Orc Lineman" })).toBe("Orc Lineman");
    expect(playerName({ positionName: "Troll" })).toBe("Troll");
  });

  it("treats a blank or whitespace name as unnamed", () => {
    expect(playerName({ name: "   ", positionName: "Thrower" })).toBe("Thrower");
  });
});

describe("playerLabel", () => {
  it("puts the shirt number in front of the name", () => {
    expect(playerLabel({ name: "Grimgutz", number: 7, positionName: "Blitzer" })).toBe(
      "#7 Grimgutz",
    );
  });

  it("numbers an unnamed player by position", () => {
    expect(playerLabel({ name: null, number: 3, positionName: "Orc Lineman" })).toBe(
      "#3 Orc Lineman",
    );
  });

  it("omits the number when the player has none", () => {
    expect(playerLabel({ name: "Grimgutz", number: null, positionName: "Blitzer" })).toBe(
      "Grimgutz",
    );
    // The type requires `number`, but data crossing a JSON boundary can still
    // arrive without it, so the runtime guard covers undefined too.
    expect(
      playerLabel({ name: "Grimgutz", positionName: "Blitzer" } as never),
    ).toBe("Grimgutz");
  });

  it("keeps number zero rather than treating it as absent", () => {
    expect(playerLabel({ name: "Zero", number: 0, positionName: "Lineman" })).toBe(
      "#0 Zero",
    );
  });
});

describe("nextPlayerNumber", () => {
  it("starts at one for an empty roster", () => {
    expect(nextPlayerNumber([])).toBe(1);
  });

  it("fills the lowest gap so a fired player's number is reused", () => {
    expect(nextPlayerNumber([1, 2, 4, 5])).toBe(3);
  });

  it("appends when the run is contiguous", () => {
    expect(nextPlayerNumber([1, 2, 3])).toBe(4);
  });

  it("ignores players with no number", () => {
    expect(nextPlayerNumber([1, null, undefined, 2])).toBe(3);
  });
});

describe("sequentialNumbers", () => {
  it("numbers a fresh squad from one", () => {
    expect(sequentialNumbers(3)).toEqual([1, 2, 3]);
  });

  it("returns nothing for an empty or negative squad", () => {
    expect(sequentialNumbers(0)).toEqual([]);
    expect(sequentialNumbers(-2)).toEqual([]);
  });
});

describe("duplicateNumbers", () => {
  it("finds nothing when every shirt is unique", () => {
    expect(duplicateNumbers([1, 2, 3])).toEqual([]);
  });

  it("reports each clashing shirt once, in order", () => {
    expect(duplicateNumbers([4, 1, 4, 2, 1, 4])).toEqual([1, 4]);
  });

  it("ignores players with no number", () => {
    expect(duplicateNumbers([null, undefined, null])).toEqual([]);
  });
});
