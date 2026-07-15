/**
 * Feature-flag registry — the single source of truth for every backlog feature.
 *
 * Each feature is gated by its own flag so it can be shipped, reverted, or
 * toggled independently. Resolution order (highest priority first):
 *   1. a runtime override (a `feature_flags` DB row — see flags.server.ts),
 *   2. an environment variable (`FLAG_<NAME>` = on/off/true/false/1/0),
 *   3. the flag's built-in default below.
 *
 * `isEnabled` is pure and works on both server and client (the client receives
 * the resolved map from the root loader). Gate routes/nav/loaders/actions with
 * it; server code that must honour DB overrides uses flags.server.ts helpers.
 */
export interface FlagDef {
  /** Built-in default when nothing overrides it. */
  default: boolean;
  /** One-line description (shown in docs / a future admin toggle UI). */
  description: string;
}

/** The env var that overrides a flag is always `FLAG_<UPPER_SNAKE>`. */
export const FLAGS = {
  inducements: {
    default: false,
    description: "Pre-game inducements + petty cash (BB2025).",
  },
  starPlayers: {
    default: false,
    description: "Hire Star Players as inducements.",
  },
  rosterManagement: {
    default: false,
    description: "Hire/fire players and buy re-rolls/staff between games.",
  },
  winningsFormula: {
    default: false,
    description: "Full winnings / Dedicated Fans formula (vs simplified D6×10k).",
  },
  editCascade: {
    default: false,
    description: "Grandfathering cascade policy for editing committed games.",
  },
  seasons: {
    default: false,
    description: "Multiple seasons per competition (scopes standings/fixtures).",
  },
  divisions: {
    default: false,
    description: "Divisions within a competition/season.",
  },
  scheduleEditor: {
    default: false,
    description: "Weeks/rounds schedule editor (rearrange, undo, re-pair, byes).",
  },
  standingsEnhancements: {
    default: false,
    description: "Adjustable points, configurable tiebreakers, contention flags.",
  },
  playoffs: {
    default: false,
    description: "Playoff brackets (seeded, single-elim + optional losers).",
  },
  statEvents: {
    default: false,
    description: "Extended stat events (catches, fouls, …) + matches-played.",
  },
  statsViews: {
    default: false,
    description: "Team/player/coach stats views, head-to-head, racial, streaks.",
  },
  coachPages: {
    default: false,
    description: "Coach (user) profile pages aggregating their teams.",
  },
  awards: {
    default: false,
    description: "Awards pages derived from stats.",
  },
  rosterCms: {
    default: false,
    description: "Admin CMS to add/edit team rosters & positionals.",
  },
  announcementsCms: {
    default: false,
    description: "Admin CMS for announcements / rules / house-rules pages.",
  },
} as const satisfies Record<string, FlagDef>;

export type FlagName = keyof typeof FLAGS;

export const FLAG_NAMES = Object.keys(FLAGS) as FlagName[];

/** The environment-variable name that overrides a flag. */
export function flagEnvVar(flag: FlagName): string {
  return `FLAG_${flag.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase()}`;
}

type FlagEnv = Record<string, unknown> | undefined;
export type FlagOverrides = Partial<Record<FlagName, boolean>>;

function parseBool(raw: unknown): boolean | undefined {
  if (raw === true || raw === false) return raw;
  if (typeof raw !== "string") return undefined;
  const v = raw.trim().toLowerCase();
  if (["on", "true", "1", "yes"].includes(v)) return true;
  if (["off", "false", "0", "no"].includes(v)) return false;
  return undefined;
}

/** Is a feature enabled? DB override > env var > built-in default. */
export function isEnabled(
  flag: FlagName,
  env?: FlagEnv,
  overrides?: FlagOverrides,
): boolean {
  if (overrides && flag in overrides && typeof overrides[flag] === "boolean") {
    return overrides[flag] as boolean;
  }
  const fromEnv = parseBool(env?.[flagEnvVar(flag)]);
  if (fromEnv !== undefined) return fromEnv;
  return FLAGS[flag].default;
}

/** Resolve every flag to a plain boolean map (for passing to the client). */
export function resolveFlags(
  env?: FlagEnv,
  overrides?: FlagOverrides,
): Record<FlagName, boolean> {
  const out = {} as Record<FlagName, boolean>;
  for (const name of FLAG_NAMES) out[name] = isEnabled(name, env, overrides);
  return out;
}
