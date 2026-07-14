/**
 * Route guards: the bridge between an HTTP request and the pure authz layer.
 *
 * Loaders/actions call these to (a) resolve the current user, (b) assemble an
 * `AuthContext` (role + the competitions they commission), and (c) redirect or
 * 403 when access is denied. Keep the DECISIONS in app/lib/authz/authz.ts (pure,
 * tested); this module only does I/O.
 */
import { eq } from "drizzle-orm";
import { redirect } from "react-router";

import {
  buildAuthContext,
  isAdmin,
  type AuthContext,
} from "~/lib/authz/authz.ts";
import { getCurrentUser } from "~/lib/auth/session.server.ts";
import { getDb } from "~/lib/db/index.ts";
import { competitionCommissioners, type User } from "~/lib/db/schema.ts";

/** Resolve the current user (or null). Never throws. */
export async function getOptionalUser(
  request: Request,
  env: Env,
): Promise<User | null> {
  return getCurrentUser(request, env);
}

/** The competition ids a user is a commissioner of. */
async function commissionerCompetitionIds(
  userId: string,
  env: Env,
): Promise<string[]> {
  const db = getDb(env);
  const rows = await db
    .select({ competitionId: competitionCommissioners.competitionId })
    .from(competitionCommissioners)
    .where(eq(competitionCommissioners.userId, userId));
  return rows.map((r) => r.competitionId);
}

/**
 * Full authorization context for the current user, or null if signed out.
 * Bundles the `User` row and the pure `AuthContext` used by authz predicates.
 */
export async function getOptionalAuthContext(
  request: Request,
  env: Env,
): Promise<{ user: User; ctx: AuthContext } | null> {
  const user = await getCurrentUser(request, env);
  if (!user) return null;
  const ids = await commissionerCompetitionIds(user.id, env);
  const ctx = buildAuthContext({ id: user.id, role: user.role }, ids);
  return { user, ctx };
}

/** Require a signed-in user; otherwise redirect to /login (preserving return). */
export async function requireUser(
  request: Request,
  env: Env,
): Promise<User> {
  const user = await getCurrentUser(request, env);
  if (!user) {
    const url = new URL(request.url);
    throw redirect(`/login?redirectTo=${encodeURIComponent(url.pathname)}`);
  }
  return user;
}

/** Require a signed-in user AND return their full auth context. */
export async function requireAuthContext(
  request: Request,
  env: Env,
): Promise<{ user: User; ctx: AuthContext }> {
  const result = await getOptionalAuthContext(request, env);
  if (!result) {
    const url = new URL(request.url);
    throw redirect(`/login?redirectTo=${encodeURIComponent(url.pathname)}`);
  }
  return result;
}

/** Require an admin; 403 if signed in but not admin, redirect if signed out. */
export async function requireAdmin(
  request: Request,
  env: Env,
): Promise<{ user: User; ctx: AuthContext }> {
  const result = await requireAuthContext(request, env);
  if (!isAdmin(result.ctx)) {
    throw new Response("Forbidden", { status: 403 });
  }
  return result;
}
