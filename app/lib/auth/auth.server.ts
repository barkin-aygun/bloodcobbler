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

/** Origin better-auth builds redirect URLs against. */
export function authBaseUrl(env: Env): string {
  return env.BETTER_AUTH_URL ?? env.APP_BASE_URL ?? "http://localhost:5173";
}

/**
 * Dev-only fallback signing secret. better-auth refuses to start without a
 * secret; in production BETTER_AUTH_SECRET MUST be set. This constant only keeps
 * local dev booting and is never a real secret.
 */
const DEV_FALLBACK_SECRET = "bloodcobbler-dev-only-insecure-secret-change-me";

function discordAvatarUrl(profile: { id?: string; avatar?: string | null }) {
  if (!profile.id || !profile.avatar) return undefined;
  return `https://cdn.discordapp.com/avatars/${profile.id}/${profile.avatar}.png`;
}

export function getAuth(env: Env) {
  const db = getDb(env);

  return betterAuth({
    baseURL: authBaseUrl(env),
    secret: env.BETTER_AUTH_SECRET ?? DEV_FALLBACK_SECRET,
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
