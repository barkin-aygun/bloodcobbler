/**
 * Drizzle ORM schema for Bloodcobbler's Cloudflare D1 (SQLite) database.
 *
 * Two groups of tables:
 *  1. Auth tables (`users`, `sessions`, `accounts`, `verifications`) — the shape
 *     better-auth expects (see app/lib/auth/auth.server.ts). `users` carries the
 *     app's global `role` plus Discord identity.
 *  2. Domain tables (`teams`, `players`, `competitions`, `matches`, …) — coach
 *     team/player *instances* that mirror the rules-engine types in
 *     app/lib/rules/types.ts. Static reference data (the 31 team definitions,
 *     skills, star players) stays in app/data and is NOT stored here.
 *
 * SQLite has no native boolean/json/enum: booleans are integers (mode:"boolean"),
 * JSON blobs are text columns (documented `$type` for the parsed shape), and
 * "enums" are text columns constrained by the app-level union types re-exported
 * below. Timestamps are unix-epoch integers.
 */
import { sql } from "drizzle-orm";
import { integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

// Relative (not the ~/ alias) so drizzle-kit can bundle this file directly.
import type { Advancement, Characteristic, TeamStyle } from "../rules/index.ts";
import { DEFAULT_LEAGUE_LIMIT } from "../leagues.ts";
import type { MatchState } from "../match/state.ts";

export type { MatchState } from "../match/state.ts";
export { UNSUBMITTED_MATCH_STATES } from "../match/state.ts";

/** A freshly-generated primary key. crypto.randomUUID exists in Workers + Node. */
const uuid = () => crypto.randomUUID();

/** Shared created/updated timestamp columns (seconds since the unix epoch). */
const timestamps = {
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
  updatedAt: integer("updated_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
};

// ---------------------------------------------------------------------------
// Auth (better-auth) — column names remapped in auth.server.ts where they differ
// from better-auth's defaults (name→handle, image→avatar).
// ---------------------------------------------------------------------------

/** Global authorization role. Commissioner is per-competition, NOT here. */
export type UserRole = "admin" | "player";

export const users = sqliteTable("users", {
  id: text("id").primaryKey().$defaultFn(uuid),
  /** Display handle (better-auth `name`). Sourced from the Discord username. */
  handle: text("handle").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" })
    .notNull()
    .default(false),
  /** Avatar URL (better-auth `image`). */
  avatar: text("avatar"),
  /** Discord user (snowflake) id, mirrored from the linked account. */
  discordId: text("discord_id").unique(),
  /** Global role. First seeded user is `admin`; everyone else `player`. */
  role: text("role").$type<UserRole>().notNull().default("player"),
  /**
   * How many leagues this user may CREATE (see app/lib/leagues.ts). Anyone may
   * start one, so the only thing worth rationing is how many; an admin raises
   * this per-user rather than handing out a role, because running three leagues
   * is not the same power as editing everybody else's. Admins are uncapped and
   * ignore this column.
   */
  leagueLimit: integer("league_limit").notNull().default(DEFAULT_LEAGUE_LIMIT),
  ...timestamps,
});

export const sessions = sqliteTable("sessions", {
  id: text("id").primaryKey().$defaultFn(uuid),
  expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
  token: text("token").notNull().unique(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  ...timestamps,
});

export const accounts = sqliteTable("accounts", {
  id: text("id").primaryKey().$defaultFn(uuid),
  /** The provider's account id (for Discord, the user's snowflake). */
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: integer("access_token_expires_at", { mode: "timestamp" }),
  refreshTokenExpiresAt: integer("refresh_token_expires_at", { mode: "timestamp" }),
  scope: text("scope"),
  password: text("password"),
  ...timestamps,
});

export const verifications = sqliteTable("verifications", {
  id: text("id").primaryKey().$defaultFn(uuid),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
  ...timestamps,
});

// ---------------------------------------------------------------------------
// Competitions
// ---------------------------------------------------------------------------

/**
 * Competition formats. `eternal` is the one this app is built around: a
 * perpetual league with no seasons, rounds or fixtures, which teams join on
 * creation and inside which any two of them may play at any time. The other
 * three are the earlier fixture-based formats, kept so historical rows keep
 * their meaning; nothing in the UI creates them any more.
 *
 * There may be MANY eternal leagues — one per community, each at its own
 * path under a single origin: bb-league.com/league/<slug>.
 */
export type CompetitionType = "eternal" | "league" | "tournament" | "exhibition";

export const competitions = sqliteTable(
  "competitions",
  {
    id: text("id").primaryKey().$defaultFn(uuid),
    type: text("type").$type<CompetitionType>().notNull(),
    /** Free-form format descriptor, e.g. "round-robin", "swiss", "single-elim". */
    format: text("format"),
    name: text("name").notNull(),
    /**
     * How a league is addressed: `bb-league.com/league/<slug>`. One Worker
     * serves every league from one origin, and this path segment is what picks
     * which one — so a league without a slug is unreachable, hence NOT NULL.
     *
     * `<slug>.bb-league.com` survives as a 301 shorthand onto the same path
     * (see resolveLeague/canonicalRedirect), which is why the slug is exactly
     * what a subdomain label may contain.
     */
    slug: text("slug").notNull(),
    /**
     * Which game this league plays. Set by its commissioner and NEVER inferred
     * from the slug — a community may name its league anything, so the slug is
     * an address, not a fact about the rules. Every team in the league
     * inherits it.
     */
    style: text("style").$type<TeamStyle>().notNull().default("elevens"),
    /** Creator; an audit field only — authority comes from a commissioner row. */
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id),
    /** Rules toggles (TV cap, death-downgrade, dev on/off, …) as JSON. */
    settings: text("settings", { mode: "json" })
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'`),
    status: text("status").$type<"draft" | "active" | "completed">()
      .notNull()
      .default("active"),
    ...timestamps,
  },
  (t) => [
    // One league per slug: the slug is how a request picks its league, so two
    // leagues claiming the same one would be ambiguous. Unconditional, unlike
    // the hostname it replaced — every league has a slug.
    uniqueIndex("one_league_per_slug").on(t.slug),
  ],
);

/**
 * Commissioner grants: a per-competition (user ↔ competition) join. Commissioner
 * is scoped to the events a user organizes — deliberately NOT a global flag.
 */
export const competitionCommissioners = sqliteTable(
  "competition_commissioners",
  {
    competitionId: text("competition_id")
      .notNull()
      .references(() => competitions.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => [uniqueIndex("commissioner_unique").on(t.competitionId, t.userId)],
);

// ---------------------------------------------------------------------------
// Teams & players (coach-owned instances; mirror rules-engine types)
// ---------------------------------------------------------------------------

/**
 * A team is either a drafted developing (league) team or a matched-play team.
 * The eternal league only produces `league` teams — every team in it develops —
 * but the column stays so pre-eternal rows keep their meaning.
 */
export type TeamMode = "league" | "tournament";

export const teams = sqliteTable("teams", {
  id: text("id").primaryKey().$defaultFn(uuid),
  ownerId: text("owner_id")
    .notNull()
    .references(() => users.id),
  /** Reference team-definition name, e.g. "Orc" (see app/data getTeam). */
  teamDefName: text("team_def_name").notNull(),
  /** Coach's chosen team name, e.g. "Da Green Machine". */
  displayName: text("display_name").notNull(),
  /** GP in the bank (rules engine STARTING_BUDGET minus draft cost). */
  treasury: integer("treasury").notNull().default(0),
  rerolls: integer("rerolls").notNull().default(0),
  assistantCoaches: integer("assistant_coaches").notNull().default(0),
  cheerleaders: integer("cheerleaders").notNull().default(0),
  apothecary: integer("apothecary", { mode: "boolean" }).notNull().default(false),
  /** Dedicated Fans (1..6) — used by the full winnings formula (winningsFormula flag). */
  dedicatedFans: integer("dedicated_fans").notNull().default(1),
  /**
   * Play mode: "league" = a drafted, developing team; "tournament" = a
   * matched-play team. BB2025: a drafted league team can't enter a tournament,
   * so it gated which competitions a team could join. The eternal league only
   * creates `league` teams; the column remains for historical rows.
   */
  mode: text("mode").$type<TeamMode>().notNull().default("league"),
  /**
   * Which game this team is built for: eleven-a-side or Blood Bowl Sevens.
   * Fixed at creation — the two are drafted against different budgets and
   * roster shapes, so a team is never converted between them, and a team may
   * only ever play another of the same style. Defaults to `elevens`, which is
   * what every team created before Sevens support existed is.
   */
  style: text("style").$type<TeamStyle>().notNull().default("elevens"),
  /** Nullable: a team may exist before being entered into a competition. */
  competitionId: text("competition_id").references(() => competitions.id, {
    onDelete: "set null",
  }),
  /** Optional division assignment within the competition (divisions feature). */
  divisionId: text("division_id"),
  /**
   * CTV at the moment the team was registered. A team may enter the eternal
   * league at any progression, so its starting value is not a constant and has
   * to be recorded to show how far it has since come. Null for teams created
   * before this was tracked.
   */
  foundedCtv: integer("founded_ctv"),
  /**
   * A retired team keeps every game, player and record it ever had, but drops
   * out of the live ladder and can no longer be challenged. Retirement is how a
   * team leaves a league that never ends.
   */
  retired: integer("retired", { mode: "boolean" }).notNull().default(false),
  ...timestamps,
});

export const players = sqliteTable("players", {
  id: text("id").primaryKey().$defaultFn(uuid),
  teamId: text("team_id")
    .notNull()
    .references(() => teams.id, { onDelete: "cascade" }),
  /** Optional given name / jersey number for the coach's own bookkeeping. */
  name: text("name"),
  number: integer("number"),
  /** Position within the team's roster definition, e.g. "Blitzer". */
  positionName: text("position_name").notNull(),
  /** Cost from the roster definition at time of hire. */
  baseCost: integer("base_cost").notNull(),
  /** Career SPP total (never decreases). */
  spp: integer("spp").notNull().default(0),
  /** Advancements taken, JSON array mirroring rules-engine `Advancement`. */
  advancements: text("advancements", { mode: "json" })
    .$type<Advancement[]>()
    .notNull()
    .default(sql`'[]'`),
  /** One entry per −1 Lasting-Injury reduction (see PlayerInstance). */
  characteristicReductions: text("characteristic_reductions", { mode: "json" })
    .$type<Characteristic[]>()
    .notNull()
    .default(sql`'[]'`),
  niggling: integer("niggling").notNull().default(0),
  missingGames: integer("missing_games").notNull().default(0),
  dead: integer("dead", { mode: "boolean" }).notNull().default(false),
  /**
   * Poached out of the roster by Blood Bowl Sevens' "The Draft" — a skilled
   * player signed by a professional team. Deliberately distinct from `dead`:
   * they are alive and keep their entire record, they are simply no longer on
   * this team. Like a retired team, they are kept rather than deleted so the
   * games they played still add up.
   */
  departed: integer("departed", { mode: "boolean" }).notNull().default(false),
  /**
   * When their coach fired them, or null while they are still on the roster.
   *
   * Firing used to be a hard DELETE, which took the player's appearances with
   * it (`player_appearances` cascades) and silently rewrote how many games the
   * team had played. A fired player is kept for the same reason a dead or
   * poached one is: the games they played do not stop having happened.
   *
   * They are NOT bound for the graveyard — that is for the dead. They are off
   * the roster, out of Team Value, and their shirt number is free again.
   *
   * A timestamp rather than the boolean `dead`/`departed` use, because those
   * two happen inside a match and `match_events` already records when; a firing
   * happens outside one, so the row is the only place the when can live.
   */
  firedAt: integer("fired_at", { mode: "timestamp" }),
  /** Who fired them: their coach, or a commissioner acting on the team. */
  firedById: text("fired_by_id").references(() => users.id),
  ...timestamps,
});

// ---------------------------------------------------------------------------
// Matches / fixtures + append-only event log
// ---------------------------------------------------------------------------

// Match state machine lives in ~/lib/match/state.ts (shared with the pure authz
// layer); MatchState + UNSUBMITTED_MATCH_STATES are re-exported at the top.
export const matches = sqliteTable("matches", {
  id: text("id").primaryKey().$defaultFn(uuid),
  competitionId: text("competition_id")
    .notNull()
    .references(() => competitions.id, { onDelete: "cascade" }),
  /** Season this fixture belongs to (seasons feature; null = implicit season). */
  seasonId: text("season_id"),
  homeTeamId: text("home_team_id")
    .notNull()
    .references(() => teams.id),
  awayTeamId: text("away_team_id")
    .notNull()
    .references(() => teams.id),
  state: text("state").$type<MatchState>().notNull().default("scheduled"),
  homeScore: integer("home_score"),
  awayScore: integer("away_score"),
  /** Optional round/week label for scheduling. */
  round: integer("round"),
  scheduledAt: integer("scheduled_at", { mode: "timestamp" }),
  /** Coach who reported the result. */
  filedById: text("filed_by_id").references(() => users.id),
  /** Opposing coach (or commissioner) who confirmed it. */
  confirmedById: text("confirmed_by_id").references(() => users.id),
  ...timestamps,
});

export const matchEvents = sqliteTable(
  "match_events",
  {
    id: text("id").primaryKey().$defaultFn(uuid),
    matchId: text("match_id")
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    /**
     * Client-supplied idempotency key (unique per match): re-sending an event
     * with the same id is a no-op, so flaky phone connections can't double-count.
     */
    clientEventId: text("client_event_id").notNull(),
    /** Event-vocabulary version, for the future bloodygit engine bridge. */
    schemaVersion: integer("schema_version").notNull().default(1),
    /** Namespaced, versioned event type, e.g. "match.touchdown" (see events.ts). */
    type: text("type").notNull(),
    /** User who recorded the event. */
    actorId: text("actor_id").references(() => users.id),
    /** Player the event concerns (scorer, casualty victim, …), if any. */
    playerId: text("player_id").references(() => players.id),
    /** Event-specific data as JSON (raw facts, never derived SPP). */
    payload: text("payload", { mode: "json" })
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'`),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => [
    uniqueIndex("match_event_idempotency").on(t.matchId, t.clientEventId),
  ],
);

// --- Inferred row types (handy in loaders/actions) -------------------------

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Team = typeof teams.$inferSelect;
export type NewTeam = typeof teams.$inferInsert;
export type Player = typeof players.$inferSelect;
export type NewPlayer = typeof players.$inferInsert;
export type Competition = typeof competitions.$inferSelect;
export type NewCompetition = typeof competitions.$inferInsert;
export type Match = typeof matches.$inferSelect;
export type NewMatch = typeof matches.$inferInsert;
export type MatchEvent = typeof matchEvents.$inferSelect;
export type NewMatchEvent = typeof matchEvents.$inferInsert;
