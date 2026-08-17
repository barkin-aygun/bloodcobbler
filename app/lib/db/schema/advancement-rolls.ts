/**
 * A random-skill roll that has been made but not yet taken.
 *
 * Rolling for a random advancement is the point of no return: once the dice are
 * down the coach must take one of the two results. That promise is only real if
 * the roll OUTLIVES the page — otherwise a refresh would deal a fresh hand and
 * a coach could spin until Block came up. So the roll is made server-side and
 * parked here, and the only thing that clears it is taking one of its offers.
 *
 * One pending roll per player (a unique index), and the SPP cost + advancement
 * number are frozen at roll time so a concurrent change cannot alter the price
 * of a roll already made. Relative imports for drizzle-kit.
 */
import { sql } from "drizzle-orm";
import { integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

import { players, users } from "../schema.ts";
import type { AdvancementType } from "../../rules/index.ts";

const uuid = () => crypto.randomUUID();

/** One 2D6 lookup: the dice, the row they addressed, and the skill. */
export interface RolledSkill {
  d1: number;
  d2: number;
  row: number;
  skill: string;
}

/** A roll discarded because the player already had it, or it duplicated the other offer. */
export interface DiscardedRoll extends RolledSkill {
  reason: "owned" | "duplicate";
}

export const advancementRolls = sqliteTable(
  "advancement_rolls",
  {
    id: text("id").primaryKey().$defaultFn(uuid),
    playerId: text("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    /** Always a random_* type — chosen skills need no roll. */
    type: text("type").$type<AdvancementType>().notNull(),
    /** The single skill category the coach elected to roll on, e.g. "G". */
    category: text("category").notNull(),
    /** The two skills on offer; the coach must take one. */
    offers: text("offers", { mode: "json" })
      .$type<RolledSkill[]>()
      .notNull()
      .default(sql`'[]'`),
    /** Discarded rolls, kept so the table can see how the result was reached. */
    rerolls: text("rerolls", { mode: "json" })
      .$type<DiscardedRoll[]>()
      .notNull()
      .default(sql`'[]'`),
    /** Frozen at roll time so the price cannot move under the coach. */
    sppCost: integer("spp_cost").notNull(),
    advNumber: integer("adv_number").notNull(),
    rolledById: text("rolled_by_id").references(() => users.id),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => [uniqueIndex("advancement_roll_player").on(t.playerId)],
);

export type AdvancementRoll = typeof advancementRolls.$inferSelect;
