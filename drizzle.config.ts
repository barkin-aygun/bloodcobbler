import { defineConfig } from "drizzle-kit";

/**
 * Drizzle Kit config: generates SQLite migrations from app/lib/db/schema.ts into
 * ./drizzle. Those `.sql` files are applied to Cloudflare D1 with
 * `wrangler d1 migrations apply bloodcobbler-db --local` (see package.json).
 *
 * We only ever run `drizzle-kit generate` (offline, no DB connection needed), so
 * no `dbCredentials` are configured — applying migrations is Wrangler's job.
 */
export default defineConfig({
  // Core schema + every feature's schema file (modular-schema convention).
  schema: ["./app/lib/db/schema.ts", "./app/lib/db/schema/*.ts"],
  out: "./drizzle",
  dialect: "sqlite",
});
