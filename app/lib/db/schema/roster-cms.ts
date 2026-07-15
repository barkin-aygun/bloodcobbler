/**
 * Custom rosters CMS — admin-authored team rosters + positionals stored in the
 * DB (alongside the vendored reference data). Relative imports for drizzle-kit.
 */
import { sql } from "drizzle-orm";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

const uuid = () => crypto.randomUUID();

export const customRosters = sqliteTable("custom_rosters", {
  id: text("id").primaryKey().$defaultFn(uuid),
  name: text("name").notNull(),
  rerollCost: integer("reroll_cost").notNull().default(60000),
  apothecary: integer("apothecary", { mode: "boolean" }).notNull().default(true),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

export const customPositions = sqliteTable("custom_positions", {
  id: text("id").primaryKey().$defaultFn(uuid),
  rosterId: text("roster_id")
    .notNull()
    .references(() => customRosters.id, { onDelete: "cascade" }),
  position: text("position").notNull(),
  cost: integer("cost").notNull(),
  qtyMax: integer("qty_max").notNull().default(1),
  ma: text("ma").notNull().default("6"),
  st: text("st").notNull().default("3"),
  ag: text("ag").notNull().default("3+"),
  pa: text("pa"),
  av: text("av").notNull().default("8+"),
  /** Comma-separated printed starting skills. */
  skills: text("skills").notNull().default(""),
  /** Comma-separated PRIMARY skill-category codes (G/A/S/P/M/D). */
  primary: text("primary").notNull().default(""),
  /** Comma-separated SECONDARY skill-category codes. */
  secondary: text("secondary").notNull().default(""),
});

export type CustomRoster = typeof customRosters.$inferSelect;
export type CustomPosition = typeof customPositions.$inferSelect;
