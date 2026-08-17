/**
 * Feature-schema barrel.
 *
 * Each feature adds one line here re-exporting its own schema file. The Drizzle
 * client (app/lib/db/index.ts) merges these with the core schema, and
 * drizzle-kit picks them up via the glob in drizzle.config.ts. Keeping them
 * separate keeps features merge-clean and independently revertible.
 */
export * from "./feature-flags.ts";
export * from "./inducements.ts";
export * from "./star-players.ts";
export * from "./divisions.ts";
export * from "./playoffs.ts";
export * from "./stat-events.ts";
export * from "./roster-cms.ts";
export * from "./cms.ts";
export * from "./seasons.ts";
export * from "./awards.ts";
export * from "./feedback.ts";
export * from "./advancement-rolls.ts";
export * from "./sevens-ceremonies.ts";
