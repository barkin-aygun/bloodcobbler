/**
 * Feature-flag runtime overrides (foundation).
 *
 * A row here overrides a flag's env/default value so an admin can toggle a
 * feature at runtime (a future admin settings page writes these). Absent row ⇒
 * fall back to env var, then the built-in default in app/lib/flags.ts.
 *
 * MODULAR-SCHEMA CONVENTION: every feature keeps its tables in its own file
 * under app/lib/db/schema/, re-exported by ./features.ts (the barrel). Use
 * RELATIVE imports (not the ~/ alias) so drizzle-kit can bundle these directly.
 */
import { sql } from "drizzle-orm";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const featureFlags = sqliteTable("feature_flags", {
  /** The flag name (matches a key in app/lib/flags.ts FLAGS). */
  name: text("name").primaryKey(),
  enabled: integer("enabled", { mode: "boolean" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

export type FeatureFlagRow = typeof featureFlags.$inferSelect;
