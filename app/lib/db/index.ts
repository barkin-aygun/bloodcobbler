/**
 * Drizzle client factory for Cloudflare D1.
 *
 * A Worker is stateless per-request, so we build the Drizzle instance from the
 * request's `env.DB` binding rather than a module-scope singleton. Call this at
 * the top of a loader/action: `const db = getDb(context.cloudflare.env);`
 *
 * The schema passed to Drizzle merges the CORE tables (schema.ts) with every
 * FEATURE's tables (schema/features.ts barrel) — see the modular-schema
 * convention in docs/features/README.md.
 */
import { drizzle } from "drizzle-orm/d1";

import * as core from "~/lib/db/schema.ts";
import * as features from "~/lib/db/schema/features.ts";

const schema = { ...core, ...features };

export type Db = ReturnType<typeof getDb>;

export function getDb(env: Env) {
  return drizzle(env.DB, { schema });
}

export { schema };
