/**
 * Player appearances — one row per player who participated in a committed game,
 * driving "matches played per player". Relative imports for drizzle-kit.
 */
import { sql } from "drizzle-orm";
import { integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

import { matches, players } from "../schema.ts";

const uuid = () => crypto.randomUUID();

export const playerAppearances = sqliteTable(
  "player_appearances",
  {
    id: text("id").primaryKey().$defaultFn(uuid),
    matchId: text("match_id")
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    playerId: text("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => [uniqueIndex("appearance_unique").on(t.matchId, t.playerId)],
);

export type PlayerAppearance = typeof playerAppearances.$inferSelect;
