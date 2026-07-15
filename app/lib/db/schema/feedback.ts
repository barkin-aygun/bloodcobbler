/**
 * User feedback (bug reports / suggestions) submitted from the in-app widget.
 *
 * Cross-cutting infra (no product flag): the widget POSTs a message plus the
 * capture context — the page it was sent from, the full URL, the browser UA, and
 * a ring buffer of recent console logs / uncaught errors (JSON) — so an admin can
 * triage without a round-trip. `user_id` is nullable (submissions may be
 * anonymous). Relative imports so drizzle-kit can bundle it.
 */
import { sql } from "drizzle-orm";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

const uuid = () => crypto.randomUUID();

export const feedback = sqliteTable("feedback", {
  id: text("id").primaryKey().$defaultFn(uuid),
  /** Submitter, or null for an anonymous / signed-out submission. */
  userId: text("user_id"),
  /** The report itself (required, capped ~2000 chars by the action). */
  message: text("message").notNull(),
  /** Full URL the report was sent from (location.href). */
  url: text("url").notNull().default(""),
  /** Just the pathname (location.pathname), for quick grouping. */
  page: text("page").notNull().default(""),
  /** Browser user-agent string. */
  userAgent: text("user_agent").notNull().default(""),
  /** JSON array of recent console entries { t, level, msg } (last ~100). */
  consoleLog: text("console_log", { mode: "json" })
    .notNull()
    .$type<{ t: string; level: string; msg: string }[]>()
    .default([]),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

export type Feedback = typeof feedback.$inferSelect;
export type NewFeedback = typeof feedback.$inferInsert;
