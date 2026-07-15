/**
 * CMS: dated announcements + static content pages (rules, interpretations, house
 * rules, links). Admin-authored. Relative imports for drizzle-kit.
 */
import { sql } from "drizzle-orm";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

const uuid = () => crypto.randomUUID();

export const announcements = sqliteTable("announcements", {
  id: text("id").primaryKey().$defaultFn(uuid),
  title: text("title").notNull(),
  body: text("body").notNull().default(""),
  published: integer("published", { mode: "boolean" }).notNull().default(true),
  /** Competition scope: null = global (admin-only); set = that event's commissioner. */
  competitionId: text("competition_id"),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

export const cmsPages = sqliteTable("cms_pages", {
  id: text("id").primaryKey().$defaultFn(uuid),
  slug: text("slug").notNull().unique(),
  title: text("title").notNull(),
  body: text("body").notNull().default(""),
  published: integer("published", { mode: "boolean" }).notNull().default(true),
  updatedAt: integer("updated_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

export type Announcement = typeof announcements.$inferSelect;
export type CmsPage = typeof cmsPages.$inferSelect;
