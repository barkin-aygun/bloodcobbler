/**
 * Persisted award winners — a season's "roll of honour", recorded when an admin
 * finalizes a season's awards (the live compute is the source at finalize time).
 * `season_id` null = an all-time finalize. Relative imports for drizzle-kit.
 */
import { sql } from "drizzle-orm";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

const uuid = () => crypto.randomUUID();

export const awardWinners = sqliteTable("award_winners", {
  id: text("id").primaryKey().$defaultFn(uuid),
  /** Season the awards were finalized for (null = all-time). */
  seasonId: text("season_id"),
  /** Award category, e.g. "Golden Boot". */
  category: text("category").notNull(),
  /** Winner label (player or coach name). */
  label: text("label").notNull(),
  value: integer("value").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

export type AwardWinner = typeof awardWinners.$inferSelect;
