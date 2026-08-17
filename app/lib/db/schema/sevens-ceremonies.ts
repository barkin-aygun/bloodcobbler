/**
 * The Blood Bowl Sevens post-game ceremony, in progress.
 *
 * Sevens teams earn no SPP; instead exactly one player per team gains a
 * randomly-rolled skill after every game. That happens in two beats, and BOTH
 * are dice:
 *
 *   1. WHO advances — either a player of the coach's choice (who then rolls a
 *      Primary skill), or a randomly selected one (who rolls a Secondary).
 *   2. WHICH skill — the standard roll of two offers, take one.
 *
 * Both results are made server-side and parked here for the same reason the
 * eleven-a-side flow parks its rolls (see advancement_rolls): a ceremony whose
 * outcome does not survive a refresh is not a ceremony, it is a slot machine.
 * The random player is picked once and stays picked; the two offers are dealt
 * once and stay dealt.
 *
 * Scoped to (match, team) rather than to a player, because the ceremony exists
 * before its player does — the selection is the first beat. Cleared when the
 * game commits. Relative imports for drizzle-kit.
 */
import { sql } from "drizzle-orm";
import { integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

import { matches, players, teams, users } from "../schema.ts";
import type { DiscardedRoll, RolledSkill } from "./advancement-rolls.ts";

const uuid = () => crypto.randomUUID();

/** Which of the two routes the coach took. */
export type SevensRoute = "chosen_player" | "random_player";

export const sevensCeremonies = sqliteTable(
  "sevens_ceremonies",
  {
    id: text("id").primaryKey().$defaultFn(uuid),
    matchId: text("match_id")
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    route: text("route").$type<SevensRoute>().notNull(),
    /** Whoever the first beat landed on. */
    playerId: text("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    /**
     * Everyone who could have been picked, recorded so a random selection can
     * be audited afterwards rather than taken on trust.
     */
    candidateIds: text("candidate_ids", { mode: "json" })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    /** Primary for the coach's pick, Secondary for a random one. */
    tier: text("tier").$type<"primary" | "secondary">().notNull(),
    /** The skill category rolled on, once the second beat has happened. */
    category: text("category"),
    /** The two skills offered; the coach must take one. Empty until rolled. */
    offers: text("offers", { mode: "json" })
      .$type<RolledSkill[]>()
      .notNull()
      .default(sql`'[]'`),
    /** Rolls discarded as owned/duplicate, kept so the table can see them. */
    rerolls: text("rerolls", { mode: "json" })
      .$type<DiscardedRoll[]>()
      .notNull()
      .default(sql`'[]'`),
    rolledById: text("rolled_by_id").references(() => users.id),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => [uniqueIndex("sevens_ceremony_match_team").on(t.matchId, t.teamId)],
);

export type SevensCeremony = typeof sevensCeremonies.$inferSelect;
