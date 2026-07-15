/**
 * Authorization — the three-tier model from authorization-model.md, as PURE
 * functions so it is exhaustively unit-testable with no DB or request:
 *
 *  - admin        → may do anything, anywhere.
 *  - commissioner → per-competition grant; may edit teams/matches WITHIN a
 *                   competition they run (not a global flag).
 *  - player       → only their OWN teams, and their OWN matches while those are
 *                   still unsubmitted (not yet handed to the opponent to confirm).
 *
 * Every server mutation must gate on one of these predicates (see
 * app/lib/authz/guards.server.ts, which wires these to the session + DB). The
 * caller assembles an `AuthContext` — the user's global role plus the set of
 * competition ids they commission — and passes plain resource facts here.
 */
import { isUnsubmitted, type MatchState } from "~/lib/match/state.ts";

export type Role = "admin" | "player";

export interface AuthUser {
  id: string;
  role: Role;
}

/** Everything the authorization layer needs about the acting user. */
export interface AuthContext {
  user: AuthUser;
  /** Competition ids this user is a commissioner of. */
  commissionerOf: ReadonlySet<string>;
}

/** The facts about a team needed to authorize an edit. */
export interface TeamRef {
  ownerId: string;
  /** Competition the team is entered in, or null if unattached. */
  competitionId: string | null;
}

/** The facts about a match needed to authorize an edit/confirm. */
export interface MatchRef {
  competitionId: string;
  state: MatchState;
  /** Owner (coach) of each participating team. */
  homeOwnerId: string;
  awayOwnerId: string;
  /** Coach who filed the result, if any (blocks self-confirmation). */
  filedById?: string | null;
}

/** Build an AuthContext from a user and their commissioner competition ids. */
export function buildAuthContext(
  user: AuthUser,
  commissionerCompetitionIds: Iterable<string> = [],
): AuthContext {
  return {
    user,
    commissionerOf: new Set(commissionerCompetitionIds),
  };
}

// --- Base predicates ---------------------------------------------------------

export function isAdmin(ctx: AuthContext): boolean {
  return ctx.user.role === "admin";
}

export function isCommissionerOf(
  ctx: AuthContext,
  competitionId: string,
): boolean {
  return ctx.commissionerOf.has(competitionId);
}

export function isMatchParticipant(ctx: AuthContext, match: MatchRef): boolean {
  return (
    ctx.user.id === match.homeOwnerId || ctx.user.id === match.awayOwnerId
  );
}

// --- Capability predicates ---------------------------------------------------

/** Only admins manage global user roles. */
export function canManageUsers(ctx: AuthContext): boolean {
  return isAdmin(ctx);
}

/** Admin, or a commissioner of this specific competition. */
export function canManageCompetition(
  ctx: AuthContext,
  competitionId: string,
): boolean {
  return isAdmin(ctx) || isCommissionerOf(ctx, competitionId);
}

/** The facts about an announcement needed to authorize managing it. */
export interface AnnouncementRef {
  /** Competition it belongs to, or null for a global (admin-only) announcement. */
  competitionId: string | null;
}

/**
 * Create/edit/delete an announcement: admin (any, incl. global); or a
 * commissioner of the announcement's competition (event-scoped announcements).
 * A global announcement (competitionId null) is admin-only.
 */
export function canManageAnnouncement(
  ctx: AuthContext,
  announcement: AnnouncementRef,
): boolean {
  if (isAdmin(ctx)) return true;
  return (
    announcement.competitionId !== null &&
    isCommissionerOf(ctx, announcement.competitionId)
  );
}

/**
 * Edit a team: admin; a commissioner of the competition the team is in; or the
 * team's owner (a player editing their own team).
 */
export function canEditTeam(ctx: AuthContext, team: TeamRef): boolean {
  if (isAdmin(ctx)) return true;
  if (team.competitionId && isCommissionerOf(ctx, team.competitionId)) {
    return true;
  }
  return team.ownerId === ctx.user.id;
}

/** View a team's private roster/ledger: owner, its competition's staff, or admin. */
export function canViewTeam(ctx: AuthContext, team: TeamRef): boolean {
  // Editing implies viewing; no extra viewers at this phase.
  return canEditTeam(ctx, team);
}

/**
 * Edit a team's actual roster (add/remove/rename players, SPP/skills/injuries,
 * treasury, re-rolls/staff): admin; the team's owner (coach); or a commissioner
 * of ANY competition the team is entered in. `teamCompetitionIds` are the
 * competitions the team plays in (a team's roster is singular/global, so a
 * commissioner edit applies team-wide).
 */
export function canEditTeamRoster(
  ctx: AuthContext,
  team: TeamRef,
  teamCompetitionIds: Iterable<string> = [],
): boolean {
  if (isAdmin(ctx)) return true;
  if (team.ownerId === ctx.user.id) return true;
  const comps = new Set<string>(teamCompetitionIds);
  if (team.competitionId) comps.add(team.competitionId);
  for (const cid of comps) if (isCommissionerOf(ctx, cid)) return true;
  return false;
}

/**
 * Edit/report a match: admin; a commissioner of its competition; or a
 * participating coach WHILE the match is still unsubmitted. Once submitted for
 * confirmation (or committed), players can no longer edit — only staff can.
 */
export function canEditMatch(ctx: AuthContext, match: MatchRef): boolean {
  if (isAdmin(ctx)) return true;
  if (isCommissionerOf(ctx, match.competitionId)) return true;
  return isMatchParticipant(ctx, match) && isUnsubmitted(match.state);
}

/**
 * Confirm a filed result: admin; a commissioner; or the participating coach who
 * did NOT file it, while the match awaits confirmation. Prevents a coach
 * rubber-stamping their own submission.
 */
export function canConfirmMatch(ctx: AuthContext, match: MatchRef): boolean {
  if (isAdmin(ctx)) return true;
  if (isCommissionerOf(ctx, match.competitionId)) return true;
  return (
    isMatchParticipant(ctx, match) &&
    match.state === "awaiting_confirm" &&
    ctx.user.id !== match.filedById
  );
}

// --- Assertion helper --------------------------------------------------------

/** Thrown when an authorization check fails; carries an HTTP 403 status. */
export class AuthorizationError extends Error {
  readonly status = 403;
  constructor(message = "You are not allowed to do that.") {
    super(message);
    this.name = "AuthorizationError";
  }
}

/** Throw AuthorizationError unless `allowed` is true. */
export function authorize(allowed: boolean, message?: string): void {
  if (!allowed) throw new AuthorizationError(message);
}
