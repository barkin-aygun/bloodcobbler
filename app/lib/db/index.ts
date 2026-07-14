/**
 * Drizzle client factory for Cloudflare D1.
 *
 * A Worker is stateless per-request, so we build the Drizzle instance from the
 * request's `env.DB` binding rather than a module-scope singleton. Call this at
 * the top of a loader/action: `const db = getDb(context.cloudflare.env);`
 */
import { drizzle } from "drizzle-orm/d1";

import * as schema from "~/lib/db/schema.ts";

export type Db = ReturnType<typeof getDb>;

export function getDb(env: Env) {
  return drizzle(env.DB, { schema });
}

export { schema };
