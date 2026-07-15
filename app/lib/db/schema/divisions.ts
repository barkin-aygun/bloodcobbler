/**
 * Divisions within a competition/season. Teams are assigned to a division via
 * teams.division_id (nullable). Relative imports for drizzle-kit bundling.
 */
import { sql } from "drizzle-orm";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

import { competitions } from "../schema.ts";

const uuid = () => crypto.randomUUID();

export const divisions = sqliteTable("divisions", {
  id: text("id").primaryKey().$defaultFn(uuid),
  competitionId: text("competition_id")
    .notNull()
    .references(() => competitions.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  /** Season this division belongs to (seasons feature; null = implicit season). */
  seasonId: text("season_id"),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

export type Division = typeof divisions.$inferSelect;
