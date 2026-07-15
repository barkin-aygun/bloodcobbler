/**
 * Star Players hired as inducements, per match/team.
 * Relative imports so drizzle-kit can bundle this directly.
 */
import { sql } from "drizzle-orm";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

import { matches, teams } from "../schema.ts";

const uuid = () => crypto.randomUUID();

export const matchStarPlayers = sqliteTable("match_star_players", {
  id: text("id").primaryKey().$defaultFn(uuid),
  matchId: text("match_id")
    .notNull()
    .references(() => matches.id, { onDelete: "cascade" }),
  teamId: text("team_id")
    .notNull()
    .references(() => teams.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  cost: integer("cost").notNull(),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

export type MatchStarPlayer = typeof matchStarPlayers.$inferSelect;
