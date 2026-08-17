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
 * The origin the coach is actually looking at — their league's subdomain.
 *
 * Matched against the allowlist rather than trusted outright, because `Host` is
 * attacker-controlled and an unchecked value would let someone aim a redirect
 * at their own site.
 */
export function siteOrigin(env: Env, request?: Request): string {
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
 * The origin better-auth runs the OAuth handshake on.
 *
 * `AUTH_ORIGIN` pins this to ONE host — the apex — so Discord only ever calls
 * back to `${AUTH_ORIGIN}/api/auth/callback/discord`. That is the whole point:
 * a redirect URI must be registered with Discord by hand, so without this every
 * new league subdomain would mean another trip to the developer portal. With it,
 * one URI covers every community, for ever.
 *
 * The handshake may still START on a league subdomain: the OAuth state cookie is
 * scoped to the parent domain (see `cookieDomain`), so it is readable when the
 * callback lands on the apex. Unset — local development — this is just the
 * origin of the request, and the flow never leaves it.
 */
export function authBaseUrl(env: Env, request?: Request): string {
  return env.AUTH_ORIGIN ?? siteOrigin(env, request);
}

/**
 * Parent domain the session cookie is scoped to, e.g. ".bb-league.com".
 *
 * This is what lets one sign-in work across every league, and what lets the
 * OAuth handshake begin on a subdomain and finish on the apex. Every host under
 * it is served by this same Worker, so sharing the cookie between them shares it
 * only with ourselves — do not point a subdomain of it at anything else.
 *
 * Unset locally, where there is a single origin and nothing to share.
 */
export function cookieDomain(env: Env): string | undefined {
  return env.COOKIE_DOMAIN || undefined;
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

/**
 * Copy every `Set-Cookie` better-auth wants to send onto our own response.
 *
 * better-auth's server API hands cookies back on a Headers object rather than
 * setting them itself, so a route that builds its own redirect and ignores them
 * silently drops them. That is not cosmetic: the OAuth handshake stores a SIGNED
 * `state` cookie at sign-in and the callback refuses the login without it
 * ("State mismatch: State not persisted correctly"), so dropping it breaks
 * sign-in completely while looking like it worked.
 *
 * Every route that calls `auth.api.*` and returns its own Response must run its
 * headers through here.
 */
export function copySetCookies(from: Headers | undefined, to: Headers): Headers {
  if (!from) return to;
  const cookies = from.getSetCookie?.() ?? [];
  if (cookies.length > 0) {
    for (const cookie of cookies) to.append("Set-Cookie", cookie);
    return to;
  }
  // Runtimes without getSetCookie() fold them into one header.
  const single = from.get("set-cookie");
  if (single) to.append("Set-Cookie", single);
  return to;
}

/**
 * better-auth's model names → our Drizzle tables.
 *
 * The Drizzle adapter resolves a table with `schema[model]`, where `model` is
 * the name AFTER any `modelName` override. Our tables are plural and its
 * defaults are singular, so the override and this map MUST agree: key the
 * schema by the plural name, not by better-auth's default.
 *
 * Getting this wrong fails at the first database touch inside the OAuth
 * handshake, with "The model X was not found in the schema object" — and it
 * cannot be caught by the DEV_AUTH login shim, which never goes through
 * better-auth at all. `auth.test.ts` asserts the two stay in step.
 */
export const AUTH_MODELS = {
  user: "users",
  session: "sessions",
  account: "accounts",
  verification: "verifications",
} as const;

export const AUTH_SCHEMA = { users, sessions, accounts, verifications } as const;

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
      // Keyed by MODEL NAME (see AUTH_MODELS), not by better-auth's defaults.
      schema: AUTH_SCHEMA,
    }),
    user: {
      modelName: AUTH_MODELS.user,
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
    session: { modelName: AUTH_MODELS.session },
    account: { modelName: AUTH_MODELS.account },
    verification: { modelName: AUTH_MODELS.verification },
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
      // Share the session (and the OAuth state) across every league subdomain.
      ...(cookieDomain(env)
        ? {
            crossSubDomainCookies: {
              enabled: true,
              domain: cookieDomain(env)!,
            },
          }
        : {}),
    },
  });
}

export type Auth = ReturnType<typeof getAuth>;
