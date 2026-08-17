/**
 * better-auth setup — Discord OAuth only, httpOnly cookie sessions, backed by
 * Drizzle + D1.
 *
 * The instance is built PER REQUEST from `env` (a Worker has no long-lived
 * process to hold secrets), so call `getAuth(env)` inside a loader/action.
 *
 * Discord credentials are NOT committed. Locally they live in `.dev.vars`
 * (gitignored); in production use `wrangler secret put`. The app must boot even
 * when they are absent — `isDiscordConfigured(env)` gates the provider, and
 * `/login` renders a "Discord not configured" screen (with a dev shim) instead
 * of crashing. See app/lib/auth/session.server.ts for the dev login path.
 */
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";

import { getDb } from "~/lib/db/index.ts";
import { users, sessions, accounts, verifications } from "~/lib/db/schema.ts";

/** True only when BOTH Discord OAuth credentials are present. */
export function isDiscordConfigured(env: Env): boolean {
  return Boolean(env.DISCORD_CLIENT_ID && env.DISCORD_CLIENT_SECRET);
}

/**
 * Every origin this deployment legitimately answers on.
 *
 * One Worker serves several hostnames (a league per subdomain), so the OAuth
 * redirect has to follow the host the coach actually arrived on — otherwise
 * signing in at one league bounces you to another. `APP_ORIGINS` is a
 * comma-separated allowlist; `APP_BASE_URL` is always included as the default.
 */
export function trustedOrigins(env: Env): string[] {
  const configured = (env.APP_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const fallback = env.BETTER_AUTH_URL ?? env.APP_BASE_URL ?? "http://localhost:5173";
  return [...new Set([...configured, fallback])];
}

/**
 * Origin better-auth builds redirect URLs against.
 *
 * When the request's own origin is one we answer on, it wins — that is what
 * makes multiple league subdomains work. It is matched against the allowlist
 * rather than trusted outright, because `Host` is attacker-controlled and an
 * unchecked value would let someone aim the OAuth callback at their own site.
 */
export function authBaseUrl(env: Env, request?: Request): string {
  const fallback = env.BETTER_AUTH_URL ?? env.APP_BASE_URL ?? "http://localhost:5173";
  if (!request) return fallback;
  let origin: string;
  try {
    origin = new URL(request.url).origin;
  } catch {
    return fallback;
  }
  return trustedOrigins(env).includes(origin) ? origin : fallback;
}

/**
 * Dev-only fallback signing secret. better-auth refuses to start without a
 * secret; in production BETTER_AUTH_SECRET MUST be set. This constant only keeps
 * local dev booting and is never a real secret.
 */
const DEV_FALLBACK_SECRET = "bloodcobbler-dev-only-insecure-secret-change-me";

/** Origins where falling back to a publicly-known signing secret is harmless. */
function isLocalOrigin(url: string): boolean {
  try {
    const { hostname } = new URL(url);
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
  } catch {
    return false;
  }
}

/**
 * The session signing secret, or a hard failure.
 *
 * The fallback is a constant committed to a public repo, so anything signed
 * with it can be forged by anyone who has read this file. That is fine on
 * localhost and unacceptable anywhere else — and "anywhere else" is exactly
 * where a forgotten `wrangler secret put` lands you. Deployments therefore
 * refuse to serve rather than quietly issuing forgeable sessions.
 */
export function sessionSecret(env: Env): string {
  if (env.BETTER_AUTH_SECRET) return env.BETTER_AUTH_SECRET;
  // Every origin must be local: one public host is enough to make the public
  // fallback unsafe.
  if (trustedOrigins(env).every(isLocalOrigin)) return DEV_FALLBACK_SECRET;
  throw new Error(
    "BETTER_AUTH_SECRET is not set. Sessions would be signed with the public " +
      "dev fallback and could be forged by anyone. Set it with: " +
      "wrangler secret put BETTER_AUTH_SECRET --env production",
  );
}

function discordAvatarUrl(profile: { id?: string; avatar?: string | null }) {
  if (!profile.id || !profile.avatar) return undefined;
  return `https://cdn.discordapp.com/avatars/${profile.id}/${profile.avatar}.png`;
}

export function getAuth(env: Env, request?: Request) {
  const db = getDb(env);

  return betterAuth({
    baseURL: authBaseUrl(env, request),
    trustedOrigins: trustedOrigins(env),
    secret: sessionSecret(env),
    database: drizzleAdapter(db, {
      provider: "sqlite",
      // Map better-auth's core models to our (plural) Drizzle tables.
      schema: {
        user: users,
        session: sessions,
        account: accounts,
        verification: verifications,
      },
    }),
    user: {
      modelName: "users",
      // Our columns differ from better-auth's defaults.
      fields: { name: "handle", image: "avatar" },
      additionalFields: {
        role: {
          type: "string",
          required: false,
          defaultValue: "player",
          // Never client-settable — only the seed script / an admin changes it.
          input: false,
        },
        discordId: { type: "string", required: false, input: false },
      },
    },
    session: { modelName: "sessions" },
    account: { modelName: "accounts" },
    verification: { modelName: "verifications" },
    socialProviders: isDiscordConfigured(env)
      ? {
          discord: {
            clientId: env.DISCORD_CLIENT_ID!,
            clientSecret: env.DISCORD_CLIENT_SECRET!,
            // Copy the Discord identity onto our user row.
            mapProfileToUser: (profile) => ({
              name: profile.global_name ?? profile.username,
              image: discordAvatarUrl(profile),
              discordId: profile.id,
            }),
          },
        }
      : {},
    advanced: {
      // Use the same UUID scheme as our Drizzle defaults.
      database: { generateId: () => crypto.randomUUID() },
    },
  });
}

export type Auth = ReturnType<typeof getAuth>;
