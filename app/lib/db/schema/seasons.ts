/**
 * Seasons — a competition runs one or more seasons. Fixtures (and divisions) are
 * scoped to a season, so standings/schedule reset per season. When the `seasons`
 * feature is off, `season_id` stays null and everything behaves as one implicit
 * season. Relative imports for drizzle-kit.
 */
import { sql } from "drizzle-orm";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

import { competitions } from "../schema.ts";

const uuid = () => crypto.randomUUID();

export const seasons = sqliteTable("seasons", {
  id: text("id").primaryKey().$defaultFn(uuid),
  competitionId: text("competition_id")
    .notNull()
    .references(() => competitions.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  /** The active season (fixtures/divisions default here). */
  isCurrent: integer("is_current", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

export type Season = typeof seasons.$inferSelect;
