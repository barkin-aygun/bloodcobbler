import { describe, it, expect } from "vitest";

import {
  buildAuthContext,
  canConfirmMatch,
  canEditMatch,
  canEditTeam,
  canEditTeamRoster,
  canManageAnnouncement,
  canManageUsers,
  canManageCompetition,
  isCommissionerOf,
  authorize,
  AuthorizationError,
  type MatchRef,
  type TeamRef,
} from "~/lib/authz/authz.ts";

const COMP = "comp-1";
const OTHER_COMP = "comp-2";

const admin = buildAuthContext({ id: "u-admin", role: "admin" }, []);
const commish = buildAuthContext({ id: "u-commish", role: "player" }, [COMP]);
const alice = buildAuthContext({ id: "u-alice", role: "player" }, []);
const bob = buildAuthContext({ id: "u-bob", role: "player" }, []);

const aliceTeam: TeamRef = { ownerId: "u-alice", competitionId: COMP };
const unattachedBobTeam: TeamRef = { ownerId: "u-bob", competitionId: null };

function match(overrides: Partial<MatchRef> = {}): MatchRef {
  return {
    competitionId: COMP,
    state: "scheduled",
    homeOwnerId: "u-alice",
    awayOwnerId: "u-bob",
    filedById: null,
    ...overrides,
  };
}

describe("global role predicates", () => {
  it("only admins manage users", () => {
    expect(canManageUsers(admin)).toBe(true);
    expect(canManageUsers(commish)).toBe(false);
    expect(canManageUsers(alice)).toBe(false);
  });

  it("commissioner grants are per-competition, not global", () => {
    expect(isCommissionerOf(commish, COMP)).toBe(true);
    expect(isCommissionerOf(commish, OTHER_COMP)).toBe(false);
    expect(canManageCompetition(commish, COMP)).toBe(true);
    expect(canManageCompetition(commish, OTHER_COMP)).toBe(false);
    expect(canManageCompetition(admin, OTHER_COMP)).toBe(true);
  });
});

describe("canEditTeamRoster", () => {
  // aliceTeam is owned by u-alice and entered in COMP (commish runs COMP).
  it("admin can edit any team's roster", () => {
    expect(canEditTeamRoster(admin, aliceTeam)).toBe(true);
    expect(canEditTeamRoster(admin, unattachedBobTeam)).toBe(true);
  });

  it("owner can edit their own team's roster", () => {
    expect(canEditTeamRoster(alice, aliceTeam)).toBe(true);
  });

  it("commissioner of the team's event can edit its roster (not the owner)", () => {
    expect(canEditTeamRoster(commish, aliceTeam)).toBe(true);
    // Also honoured when the competition ids are passed explicitly.
    expect(canEditTeamRoster(commish, { ownerId: "u-x", competitionId: null }, [COMP])).toBe(true);
  });

  it("a coach cannot edit a DIFFERENT team's roster", () => {
    expect(canEditTeamRoster(bob, aliceTeam)).toBe(false);
  });

  it("a commissioner of a DIFFERENT event cannot edit the team's roster", () => {
    const otherCommish = buildAuthContext({ id: "u-oc", role: "player" }, [OTHER_COMP]);
    expect(canEditTeamRoster(otherCommish, aliceTeam)).toBe(false);
  });
});

describe("canManageAnnouncement", () => {
  it("admin manages any announcement, including global", () => {
    expect(canManageAnnouncement(admin, { competitionId: COMP })).toBe(true);
    expect(canManageAnnouncement(admin, { competitionId: null })).toBe(true);
  });

  it("commissioner manages announcements for competitions they run", () => {
    expect(canManageAnnouncement(commish, { competitionId: COMP })).toBe(true);
    expect(canManageAnnouncement(commish, { competitionId: OTHER_COMP })).toBe(false);
  });

  it("commissioner cannot manage a GLOBAL announcement", () => {
    expect(canManageAnnouncement(commish, { competitionId: null })).toBe(false);
  });

  it("a plain coach cannot manage any announcement", () => {
    expect(canManageAnnouncement(alice, { competitionId: COMP })).toBe(false);
    expect(canManageAnnouncement(alice, { competitionId: null })).toBe(false);
  });
});

describe("canEditTeam", () => {
  it("admin can edit any team", () => {
    expect(canEditTeam(admin, aliceTeam)).toBe(true);
    expect(canEditTeam(admin, unattachedBobTeam)).toBe(true);
  });

  it("owner can edit their own team", () => {
    expect(canEditTeam(alice, aliceTeam)).toBe(true);
    expect(canEditTeam(bob, unattachedBobTeam)).toBe(true);
  });

  it("player cannot edit someone else's team", () => {
    expect(canEditTeam(bob, aliceTeam)).toBe(false);
    expect(canEditTeam(alice, unattachedBobTeam)).toBe(false);
  });

  it("commissioner can edit teams within their competition only", () => {
    expect(canEditTeam(commish, aliceTeam)).toBe(true); // aliceTeam in COMP
    // Bob's team is unattached -> commissioner scope does not apply.
    expect(canEditTeam(commish, unattachedBobTeam)).toBe(false);
    // A team in a different competition is out of scope.
    expect(canEditTeam(commish, { ownerId: "u-x", competitionId: OTHER_COMP })).toBe(
      false,
    );
  });
});

describe("canEditMatch", () => {
  it("participant may edit only while unsubmitted", () => {
    expect(canEditMatch(alice, match({ state: "scheduled" }))).toBe(true);
    expect(canEditMatch(alice, match({ state: "live" }))).toBe(true);
    expect(canEditMatch(alice, match({ state: "reported" }))).toBe(true);
    expect(canEditMatch(alice, match({ state: "awaiting_confirm" }))).toBe(false);
    expect(canEditMatch(alice, match({ state: "committed" }))).toBe(false);
  });

  it("non-participant player cannot edit", () => {
    const carol = buildAuthContext({ id: "u-carol", role: "player" }, []);
    expect(canEditMatch(carol, match())).toBe(false);
  });

  it("commissioner and admin can edit even after submission", () => {
    expect(canEditMatch(commish, match({ state: "committed" }))).toBe(true);
    expect(canEditMatch(admin, match({ state: "committed" }))).toBe(true);
  });
});

describe("editing committed results", () => {
  // The commissioner/admin "Edit result" affordance and its server guard both
  // key off canEditMatch (which stays true for staff on a committed match) and
  // canManageCompetition; a participating coach is blocked once committed.
  const committed = match({ state: "committed", filedById: "u-alice" });

  it("commissioner of the competition can edit a committed result", () => {
    expect(canEditMatch(commish, committed)).toBe(true);
    expect(canManageCompetition(commish, COMP)).toBe(true);
  });

  it("admin can edit a committed result", () => {
    expect(canEditMatch(admin, committed)).toBe(true);
  });

  it("a participating coach cannot edit a committed result", () => {
    expect(canEditMatch(alice, committed)).toBe(false); // filed it, now locked
    expect(canEditMatch(bob, committed)).toBe(false); // opponent, also locked
    expect(canManageCompetition(alice, COMP)).toBe(false);
  });

  it("a commissioner of a DIFFERENT competition cannot edit it", () => {
    const otherCommish = buildAuthContext({ id: "u-x", role: "player" }, [OTHER_COMP]);
    expect(canEditMatch(otherCommish, committed)).toBe(false);
  });
});

describe("canConfirmMatch", () => {
  it("only the non-filing participant confirms, and only while awaiting", () => {
    const m = match({ state: "awaiting_confirm", filedById: "u-alice" });
    expect(canConfirmMatch(bob, m)).toBe(true); // opponent confirms
    expect(canConfirmMatch(alice, m)).toBe(false); // filer cannot self-confirm
  });

  it("cannot confirm before submission", () => {
    const m = match({ state: "reported", filedById: "u-alice" });
    expect(canConfirmMatch(bob, m)).toBe(false);
  });

  it("commissioner/admin can confirm (override)", () => {
    const m = match({ state: "awaiting_confirm", filedById: "u-alice" });
    expect(canConfirmMatch(commish, m)).toBe(true);
    expect(canConfirmMatch(admin, m)).toBe(true);
  });
});

describe("authorize()", () => {
  it("throws AuthorizationError (403) when denied", () => {
    expect(() => authorize(false, "nope")).toThrowError(AuthorizationError);
    try {
      authorize(false);
    } catch (e) {
      expect((e as AuthorizationError).status).toBe(403);
    }
  });

  it("passes silently when allowed", () => {
    expect(() => authorize(true)).not.toThrow();
  });
});
