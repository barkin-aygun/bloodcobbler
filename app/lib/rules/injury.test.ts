import { describe, expect, it } from "vitest";

import {
  casualtyResult,
  effectFor,
  injuryRoll,
  lastingInjury,
} from "./injury";

describe("2D6 injury roll", () => {
  it("reads the standard table", () => {
    expect(injuryRoll(2)).toBe("stunned");
    expect(injuryRoll(7)).toBe("stunned");
    expect(injuryRoll(8)).toBe("ko");
    expect(injuryRoll(9)).toBe("ko");
    expect(injuryRoll(10)).toBe("casualty");
    expect(injuryRoll(12)).toBe("casualty");
  });

  it("reads the harsher Stunty table", () => {
    expect(injuryRoll(6, true)).toBe("stunned");
    expect(injuryRoll(8, true)).toBe("ko");
    expect(injuryRoll(9, true)).toBe("badly_hurt");
    expect(injuryRoll(10, true)).toBe("casualty");
  });
});

describe("D16 casualty table", () => {
  it("maps every band", () => {
    expect(casualtyResult(1)).toBe("badly_hurt");
    expect(casualtyResult(8)).toBe("badly_hurt");
    expect(casualtyResult(9)).toBe("seriously_hurt");
    expect(casualtyResult(11)).toBe("serious_injury");
    expect(casualtyResult(13)).toBe("lasting_injury");
    expect(casualtyResult(15)).toBe("dead");
    expect(casualtyResult(16)).toBe("dead");
  });

  it("applies the right effects", () => {
    expect(effectFor("badly_hurt").missGames).toBe(0);
    expect(effectFor("seriously_hurt").missGames).toBe(1);
    expect(effectFor("serious_injury")).toMatchObject({ missGames: 1, niggling: true });
    expect(effectFor("lasting_injury")).toMatchObject({ missGames: 1, characteristicLoss: true });
    expect(effectFor("dead").dead).toBe(true);
  });
});

describe("D6 lasting injury sub-table", () => {
  it("maps rolls to the characteristic lost", () => {
    expect(lastingInjury(1)).toBe("AV");
    expect(lastingInjury(2)).toBe("AV");
    expect(lastingInjury(3)).toBe("MA");
    expect(lastingInjury(4)).toBe("PA");
    expect(lastingInjury(5)).toBe("AG");
    expect(lastingInjury(6)).toBe("ST");
  });
});
