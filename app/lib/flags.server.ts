/**
 * Server-side flag resolution that honours runtime DB overrides.
 *
 *  - `flagOverrides(db)` reads the `feature_flags` table into an overrides map.
 *  - `resolveServerFlags(env, db)` returns the fully-resolved boolean map
 *    (DB > env > default) for passing to the client (root loader).
 *  - `requireFlag(flag, env, db)` throws a 404 Response when a feature is off,
 *    so a feature's loaders/actions can gate themselves in one line.
 */
import {
  FLAG_NAMES,
  isEnabled,
  resolveFlags,
  type FlagName,
  type FlagOverrides,
} from "~/lib/flags.ts";
import type { Db } from "~/lib/db/index.ts";
import { featureFlags } from "~/lib/db/schema/features.ts";

export async function flagOverrides(db: Db): Promise<FlagOverrides> {
  const overrides: FlagOverrides = {};
  try {
    const rows = await db
      .select({ name: featureFlags.name, enabled: featureFlags.enabled })
      .from(featureFlags);
    const known = new Set<string>(FLAG_NAMES);
    for (const r of rows) {
      if (known.has(r.name)) overrides[r.name as FlagName] = r.enabled;
    }
  } catch {
    // Table may not exist yet (pre-migration) — fall back to env/defaults.
  }
  return overrides;
}

export async function resolveServerFlags(
  env: Env,
  db: Db,
): Promise<Record<FlagName, boolean>> {
  return resolveFlags(
    env as unknown as Record<string, unknown>,
    await flagOverrides(db),
  );
}

/** Throw 404 unless the feature is enabled (DB override > env > default). */
export async function requireFlag(
  flag: FlagName,
  env: Env,
  db: Db,
): Promise<void> {
  const on = isEnabled(
    flag,
    env as unknown as Record<string, unknown>,
    await flagOverrides(db),
  );
  if (!on) {
    throw new Response("This feature is not enabled.", { status: 404 });
  }
}
