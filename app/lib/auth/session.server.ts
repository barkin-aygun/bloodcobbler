/**
 * Session resolution: turn an incoming request into the current `User` (or null).
 *
 * Two sources, checked in order:
 *  1. A real better-auth session cookie (the production Discord flow).
 *  2. A dev-only signed cookie set by the local login shim — ONLY when
 *     `env.DEV_AUTH === "true"`. This lets the app (and the authorization model)
 *     be exercised locally before Discord credentials exist. It is inert in
 *     production because DEV_AUTH is never set there.
 *
 * Everything here is server-only (`.server` suffix keeps it out of client bundles).
 */
import { eq } from "drizzle-orm";

import { getAuth } from "~/lib/auth/auth.server.ts";
import { getDb } from "~/lib/db/index.ts";
import { users, type User } from "~/lib/db/schema.ts";

const DEV_COOKIE = "bc_dev_session";
const DEV_FALLBACK_SECRET = "bloodcobbler-dev-only-insecure-secret-change-me";

export function isDevAuthEnabled(env: Env): boolean {
  return env.DEV_AUTH === "true";
}

// --- HMAC signing for the dev cookie (Web Crypto, available in Workers) ------

function signingSecret(env: Env): string {
  return env.BETTER_AUTH_SECRET ?? DEV_FALLBACK_SECRET;
}

function toBase64Url(bytes: ArrayBuffer): string {
  const b64 = btoa(String.fromCharCode(...new Uint8Array(bytes)));
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hmac(value: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(value),
  );
  return toBase64Url(sig);
}

/** Serialize a signed dev-session cookie carrying `userId`. */
export async function createDevSessionCookie(
  userId: string,
  env: Env,
): Promise<string> {
  const sig = await hmac(userId, signingSecret(env));
  const value = `${userId}.${sig}`;
  return `${DEV_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800`;
}

/** A Set-Cookie value that clears the dev session. */
export function clearDevSessionCookie(): string {
  return `${DEV_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return rest.join("=");
  }
  return undefined;
}

async function devSessionUserId(
  request: Request,
  env: Env,
): Promise<string | null> {
  if (!isDevAuthEnabled(env)) return null;
  const raw = readCookie(request, DEV_COOKIE);
  if (!raw) return null;
  const idx = raw.lastIndexOf(".");
  if (idx <= 0) return null;
  const userId = raw.slice(0, idx);
  const sig = raw.slice(idx + 1);
  const expected = await hmac(userId, signingSecret(env));
  // Constant-ish comparison; lengths are fixed so early-out is acceptable here.
  if (sig !== expected) return null;
  return userId;
}

// --- Unified resolution ------------------------------------------------------

/** Resolve the signed-in user, or null. Never throws. */
export async function getCurrentUser(
  request: Request,
  env: Env,
): Promise<User | null> {
  const db = getDb(env);

  // 1. Real better-auth session.
  try {
    const auth = getAuth(env, request);
    const session = await auth.api.getSession({ headers: request.headers });
    if (session?.user?.id) {
      const row = await db.query.users.findFirst({
        where: eq(users.id, session.user.id),
      });
      if (row) return row;
    }
  } catch {
    // A malformed/expired cookie must not break page loads.
  }

  // 2. Dev shim.
  const devId = await devSessionUserId(request, env);
  if (devId) {
    const row = await db.query.users.findFirst({
      where: eq(users.id, devId),
    });
    if (row) return row;
  }

  return null;
}
