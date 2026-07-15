/**
 * Inducements feature schema — per-match, per-team inducement purchases.
 * Relative imports so drizzle-kit can bundle this directly.
 */
import { sql } from "drizzle-orm";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

import { matches, teams } from "../schema.ts";

const uuid = () => crypto.randomUUID();

export const matchInducements = sqliteTable("match_inducements", {
  id: text("id").primaryKey().$defaultFn(uuid),
  matchId: text("match_id")
    .notNull()
    .references(() => matches.id, { onDelete: "cascade" }),
  teamId: text("team_id")
    .notNull()
    .references(() => teams.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  /** Unit cost in gold (from the catalog at purchase time). */
  cost: integer("cost").notNull(),
  qty: integer("qty").notNull().default(1),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

export type MatchInducement = typeof matchInducements.$inferSelect;
