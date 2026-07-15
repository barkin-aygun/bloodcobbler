/**
 * Playoffs: a single-elimination bracket seeded from a competition's standings.
 * Multiple playoffs per competition (e.g. top-half + bottom-half). Relative
 * imports for drizzle-kit bundling.
 */
import { sql } from "drizzle-orm";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

import { competitions } from "../schema.ts";

const uuid = () => crypto.randomUUID();

export const playoffs = sqliteTable("playoffs", {
  id: text("id").primaryKey().$defaultFn(uuid),
  competitionId: text("competition_id")
    .notNull()
    .references(() => competitions.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  /** Bracket size (power of two). */
  size: integer("size").notNull(),
  /** Also run a consolation (losers) bracket for round-1 losers. */
  losers: integer("losers", { mode: "boolean" }).notNull().default(false),
  /** Double-elim: the losers-bracket winner meets the winners champ in a grand final. */
  grandFinal: integer("grand_final", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

export const playoffGames = sqliteTable("playoff_games", {
  id: text("id").primaryKey().$defaultFn(uuid),
  playoffId: text("playoff_id")
    .notNull()
    .references(() => playoffs.id, { onDelete: "cascade" }),
  /** "winners" (main) or "losers" (consolation) bracket. */
  bracket: text("bracket").notNull().default("winners"),
  round: integer("round").notNull(), // 1 = first round
  matchIndex: integer("match_index").notNull(), // 0-based within the round
  homeTeamId: text("home_team_id"),
  awayTeamId: text("away_team_id"),
  winnerTeamId: text("winner_team_id"),
});

export type Playoff = typeof playoffs.$inferSelect;
export type PlayoffGame = typeof playoffGames.$inferSelect;
