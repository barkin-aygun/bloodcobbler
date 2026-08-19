import { describe, expect, it } from "vitest";

import { DEFAULT_LEAGUE_LIMIT, joinCheck, leagueAllowance } from "./leagues.ts";

const coach = { role: "player" as const, leagueLimit: DEFAULT_LEAGUE_LIMIT };
const admin = { role: "admin" as const, leagueLimit: DEFAULT_LEAGUE_LIMIT };

describe("leagueAllowance", () => {
  it("lets a coach create up to their limit, two by default", () => {
    expect(DEFAULT_LEAGUE_LIMIT).toBe(2);
    expect(leagueAllowance(coach, 0).remaining).toBe(2);
    expect(leagueAllowance(coach, 1).allowed).toBe(true);
    expect(leagueAllowance(coach, 1).remaining).toBe(1);
  });

  it("stops them at the limit and says why", () => {
    const at = leagueAllowance(coach, 2);
    expect(at.allowed).toBe(false);
    expect(at.remaining).toBe(0);
    expect(at.reason).toMatch(/2 of the 2/);
    // Already over the limit (an admin lowered it) is still just "no".
    expect(leagueAllowance(coach, 5).allowed).toBe(false);
    expect(leagueAllowance(coach, 5).remaining).toBe(0);
  });

  it("honours a per-user exemption", () => {
    const exempt = { role: "player" as const, leagueLimit: 5 };
    expect(leagueAllowance(exempt, 2).allowed).toBe(true);
    expect(leagueAllowance(exempt, 4).remaining).toBe(1);
    expect(leagueAllowance(exempt, 5).allowed).toBe(false);
  });

  it("a limit of zero bars creation outright", () => {
    const barred = { role: "player" as const, leagueLimit: 0 };
    const a = leagueAllowance(barred, 0);
    expect(a.allowed).toBe(false);
    expect(a.reason).toMatch(/cannot create leagues/);
  });

  it("distrusts a nonsense limit rather than inverting the cap", () => {
    expect(leagueAllowance({ role: "player", leagueLimit: -3 }, 0).allowed).toBe(false);
    expect(leagueAllowance({ role: "player", leagueLimit: NaN }, 0).allowed).toBe(false);
    expect(leagueAllowance({ role: "player", leagueLimit: 2.9 }, 2).allowed).toBe(false);
  });

  it("does not cap admins, who can already edit every league", () => {
    const a = leagueAllowance(admin, 99);
    expect(a.allowed).toBe(true);
    expect(a.limit).toBeNull();
    expect(a.remaining).toBeNull();
  });
});

describe("joinCheck", () => {
  const fresh = { style: "elevens" as const, competitionId: null, gamesPlayed: 0 };
  const co = { id: "co", name: "CO Eternal", style: "elevens" as const };
  const sevens = { id: "s7", name: "CO Sevens", style: "sevens" as const };

  it("lets an unaffiliated team join a league of its game", () => {
    expect(joinCheck(fresh, co).ok).toBe(true);
  });

  it("lets a team that has not played switch or leave freely", () => {
    const joined = { ...fresh, competitionId: "other" };
    expect(joinCheck(joined, co).ok).toBe(true);
    expect(joinCheck(joined, null).ok).toBe(true);
  });

  it("pins a team that has played, so its opponents' records cannot move", () => {
    const veteran = { ...fresh, competitionId: "co", gamesPlayed: 6 };
    const moved = joinCheck(veteran, { id: "other", name: "Elsewhere", style: "elevens" });
    expect(moved.ok).toBe(false);
    expect(moved.reason).toMatch(/played 6 games/);
    expect(joinCheck(veteran, null).ok).toBe(false); // leaving is the same move
  });

  it("re-saving the league a team is already in is never an error", () => {
    const veteran = { ...fresh, competitionId: "co", gamesPlayed: 6 };
    expect(joinCheck(veteran, co).ok).toBe(true);
    // Including "no league" for a team that has none.
    expect(joinCheck({ ...fresh, gamesPlayed: 3 }, null).ok).toBe(true);
  });

  it("keeps a team to its own game", () => {
    const wrong = joinCheck(fresh, sevens);
    expect(wrong.ok).toBe(false);
    expect(wrong.reason).toMatch(/Sevens/);
    expect(joinCheck({ ...fresh, style: "sevens" }, sevens).ok).toBe(true);
  });

  it("counts games before style, so a veteran hears one reason not two", () => {
    const veteran = { ...fresh, competitionId: "co", gamesPlayed: 2 };
    expect(joinCheck(veteran, sevens).reason).toMatch(/played 2 games/);
  });
});
