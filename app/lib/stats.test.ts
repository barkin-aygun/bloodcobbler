import { describe, it, expect } from "vitest";

import {
  currentStreak,
  draftedByTeam,
  headToHead,
  headToHeadDetail,
  racialRecords,
  resultsForTeam,
  tallyPlayerEvents,
  teamsRecord,
} from "~/lib/stats.ts";

describe("tallyPlayerEvents", () => {
  it("counts key SPP events per player", () => {
    const t = tallyPlayerEvents([
      { playerId: "p1", type: "match.touchdown" },
      { playerId: "p1", type: "match.touchdown" },
      { playerId: "p1", type: "player.casualty" },
      { playerId: "p2", type: "player.mvp" },
      { playerId: null, type: "match.touchdown" }, // no player → ignored
      { playerId: "p1", type: "match.result_filed" }, // non-stat → ignored
    ]);
    expect(t.get("p1")).toMatchObject({ touchdowns: 2, casualties: 1 });
    expect(t.get("p2")).toMatchObject({ mvps: 1 });
  });
});

describe("headToHead", () => {
  it("tallies committed results between two teams (A perspective)", () => {
    const matches = [
      { homeTeamId: "a", awayTeamId: "b", homeScore: 2, awayScore: 1, state: "committed" },
      { homeTeamId: "b", awayTeamId: "a", homeScore: 3, awayScore: 0, state: "committed" },
      { homeTeamId: "a", awayTeamId: "b", homeScore: 1, awayScore: 1, state: "committed" },
      { homeTeamId: "a", awayTeamId: "c", homeScore: 5, awayScore: 0, state: "committed" }, // other team
      { homeTeamId: "a", awayTeamId: "b", homeScore: null, awayScore: null, state: "scheduled" },
    ];
    expect(headToHead("a", "b", matches)).toEqual({ aWins: 1, bWins: 1, draws: 1 });
  });
});

describe("teamsRecord", () => {
  it("aggregates W-D-L across a coach's teams", () => {
    const matches = [
      { homeTeamId: "a", awayTeamId: "x", homeScore: 2, awayScore: 1, state: "committed" }, // a win
      { homeTeamId: "y", awayTeamId: "b", homeScore: 3, awayScore: 0, state: "committed" }, // b loss
      { homeTeamId: "a", awayTeamId: "z", homeScore: 1, awayScore: 1, state: "committed" }, // a draw
      { homeTeamId: "a", awayTeamId: "w", homeScore: null, awayScore: null, state: "scheduled" },
    ];
    expect(teamsRecord(["a", "b"], matches)).toEqual({ wins: 1, draws: 1, losses: 1 });
  });
});

describe("streaks + racial", () => {
  it("computes the current streak from the tail", () => {
    const matches = [
      { homeTeamId: "a", awayTeamId: "b", homeScore: 2, awayScore: 0, state: "committed" }, // a W
      { homeTeamId: "a", awayTeamId: "b", homeScore: 3, awayScore: 1, state: "committed" }, // a W
    ];
    expect(currentStreak(resultsForTeam("a", matches))).toEqual({ kind: "W", length: 2 });
    expect(currentStreak(resultsForTeam("b", matches))).toEqual({ kind: "L", length: 2 });
    const racial = racialRecords([{ id: "a", teamDefName: "Orc" }, { id: "b", teamDefName: "Human" }], matches);
    expect(racial.find((r) => r.race === "Orc")).toMatchObject({ wins: 2 });
  });
});

describe("headToHeadDetail", () => {
  it("adds games + touchdowns to the record", () => {
    const matches = [
      { homeTeamId: "a", awayTeamId: "b", homeScore: 2, awayScore: 1, state: "committed" },
      { homeTeamId: "b", awayTeamId: "a", homeScore: 3, awayScore: 0, state: "committed" },
      { homeTeamId: "a", awayTeamId: "c", homeScore: 5, awayScore: 0, state: "committed" }, // other
    ];
    expect(headToHeadDetail("a", "b", matches)).toEqual({ games: 2, aWins: 1, bWins: 1, draws: 0, aTds: 2, bTds: 4 });
  });
});

describe("draftedByTeam", () => {
  const TEAMS = [
    { id: "a", name: "Altdorf Sevens" },
    { id: "b", name: "Gouged Eye Seven" },
    { id: "c", name: "Untouched" },
  ];

  it("counts only players signed away, by team, biggest loss first", () => {
    const rows = draftedByTeam(
      [
        { teamId: "a", departed: true },
        { teamId: "a", departed: true },
        { teamId: "a", departed: false },
        { teamId: "b", departed: true },
        { teamId: "c", departed: false },
      ],
      TEAMS,
    );
    expect(rows).toEqual([
      { teamId: "a", team: "Altdorf Sevens", lost: 2 },
      { teamId: "b", team: "Gouged Eye Seven", lost: 1 },
    ]);
  });

  it("leaves out teams that have lost nobody", () => {
    expect(draftedByTeam([{ teamId: "c", departed: false }], TEAMS)).toEqual([]);
  });

  it("survives a player whose team is not in the list", () => {
    expect(draftedByTeam([{ teamId: "gone", departed: true }], TEAMS)).toEqual([
      { teamId: "gone", team: "Unknown team", lost: 1 },
    ]);
  });
});
