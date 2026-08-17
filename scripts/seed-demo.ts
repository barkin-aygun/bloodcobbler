/**
 * DEV-ONLY demo seed for the LOCAL D1 database.
 *
 *   npm run db:seed:demo
 *
 * Builds a small, believable eternal league:
 *   - the four fixed DEV_AUTH personas, all of whom own teams (Cyrus also
 *     commissions the league, Ada is also the global admin);
 *   - EIGHT teams split 3-2-2-1 between them, because one coach running several
 *     teams at once is the normal case here rather than an edge case;
 *   - NO games played. Every squad arrives already developed, which is exactly
 *     the "register a team at any progression" case the league is built around.
 *
 * The squads are REAL teams exported from FUMBBL (see app/data/fumbbl/README.md)
 * rather than generated, so roster shapes are lopsided and lived-in: a lineman
 * with two skills beside a star with none, niggles, a busted characteristic.
 * They are imported through `buildRegistration` — the same path a coach uses —
 * so the seed cannot create a team a human could not.
 *
 * Deterministic and idempotent: fixed ids + INSERT OR IGNORE. Local only.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DEV_USERS } from "../app/lib/auth/dev-users.ts";
import { FUMBBL_TEAMS } from "~/data/fumbbl/index.ts";
import { getTeam } from "~/data/schema.ts";
import { toRegistration } from "~/lib/fumbbl.ts";
import { buildRegistration } from "~/lib/registration.ts";
import { toEngineTeamDef } from "~/lib/rosters.ts";

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const n = (v: number | null | undefined) => (v === null || v === undefined ? "NULL" : String(v));

// Two leagues, because a league now plays ONE game and its commissioner says
// which. `*.localhost` resolves to 127.0.0.1, so both are reachable in dev:
//   http://localhost:5173          → the eleven-a-side league
//   http://sevens.localhost:5173   → the Sevens league
const LEAGUE_ID = "demo-eternal-league";
const LEAGUE_NAME = "The Eternal League";
const LEAGUE_HOST = "localhost:5173";
const SEVENS_LEAGUE_ID = "demo-sevens-league";
const SEVENS_LEAGUE_NAME = "The Eternal Sevens";
const SEVENS_LEAGUE_HOST = "sevens.localhost:5173";

/**
 * Who owns what: 3-2-2-1 over the four personas, in FUMBBL_TEAMS order.
 * Grishnak carries three so the "many teams per coach" case is visible the
 * moment you sign in as him.
 */
const OWNERSHIP: { user: (typeof DEV_USERS)[keyof typeof DEV_USERS]; count: number }[] = [
  { user: DEV_USERS.coachA, count: 3 },
  { user: DEV_USERS.coachB, count: 2 },
  { user: DEV_USERS.commissioner, count: 2 },
  { user: DEV_USERS.admin, count: 1 },
];

const lines: string[] = ["PRAGMA defer_foreign_keys = true;"];

const insertUser = (id: string, handle: string, email: string, role: string, discord: string) =>
  lines.push(
    `INSERT OR IGNORE INTO users (id, handle, email, email_verified, role, discord_id) VALUES (${q(id)}, ${q(handle)}, ${q(email)}, 1, ${q(role)}, ${q(discord)});`,
  );

insertUser(DEV_USERS.admin.id, DEV_USERS.admin.handle, DEV_USERS.admin.email, "admin", "dev-admin");
insertUser(DEV_USERS.commissioner.id, DEV_USERS.commissioner.handle, DEV_USERS.commissioner.email, "player", "dev-commish");
insertUser(DEV_USERS.coachA.id, DEV_USERS.coachA.handle, DEV_USERS.coachA.email, "player", "dev-coach-a");
insertUser(DEV_USERS.coachB.id, DEV_USERS.coachB.handle, DEV_USERS.coachB.email, "player", "dev-coach-b");

// Both leagues. Cyrus commissions each; ownership is only an audit field.
lines.push(
  `INSERT OR IGNORE INTO competitions (id, type, format, name, hostname, style, owner_id, status) VALUES (${q(LEAGUE_ID)}, 'eternal', 'eternal', ${q(LEAGUE_NAME)}, ${q(LEAGUE_HOST)}, 'elevens', ${q(DEV_USERS.commissioner.id)}, 'active');`,
  `INSERT OR IGNORE INTO competition_commissioners (competition_id, user_id) VALUES (${q(LEAGUE_ID)}, ${q(DEV_USERS.commissioner.id)});`,
  `INSERT OR IGNORE INTO competitions (id, type, format, name, hostname, style, owner_id, status) VALUES (${q(SEVENS_LEAGUE_ID)}, 'eternal', 'eternal', ${q(SEVENS_LEAGUE_NAME)}, ${q(SEVENS_LEAGUE_HOST)}, 'sevens', ${q(DEV_USERS.commissioner.id)}, 'active');`,
  `INSERT OR IGNORE INTO competition_commissioners (competition_id, user_id) VALUES (${q(SEVENS_LEAGUE_ID)}, ${q(DEV_USERS.commissioner.id)});`,
);

// --- Teams -------------------------------------------------------------------

const owners = OWNERSHIP.flatMap((o) => Array.from({ length: o.count }, () => o.user));
if (owners.length !== FUMBBL_TEAMS.length) {
  throw new Error(`Ownership covers ${owners.length} teams but ${FUMBBL_TEAMS.length} are vendored.`);
}

const summary: string[] = [];
const notes: string[] = [];

FUMBBL_TEAMS.forEach((raw, i) => {
  const owner = owners[i]!;
  const def = getTeam(raw.roster.name);
  if (!def) throw new Error(`No BB2025 team definition for "${raw.roster.name}".`);

  const converted = toRegistration(raw, def);
  if (converted.unresolved.length) {
    throw new Error(`${raw.name}: could not map ${converted.unresolved.join(", ")}`);
  }
  // Same authoritative validation a coach's registration goes through.
  const built = buildRegistration(toEngineTeamDef(def), converted.registration);
  if (!built.ok) {
    throw new Error(`${raw.name} is not a legal BB2025 team: ${built.errors.join("; ")}`);
  }
  for (const note of converted.adjustments) notes.push(`  ${raw.name}: ${note}`);

  const teamId = `demo-team-${i + 1}`;
  const eq = converted.registration.equipment;
  lines.push(
    `INSERT OR IGNORE INTO teams (id, owner_id, team_def_name, display_name, treasury, rerolls, assistant_coaches, cheerleaders, apothecary, dedicated_fans, mode, style, competition_id, founded_ctv, retired) VALUES (${q(teamId)}, ${q(owner.id)}, ${q(def.name)}, ${q(converted.displayName)}, ${converted.registration.treasury}, ${eq.rerolls}, ${eq.assistantCoaches}, ${eq.cheerleaders}, ${eq.apothecary ? 1 : 0}, ${converted.registration.dedicatedFans}, 'league', 'elevens', ${q(LEAGUE_ID)}, ${built.ctv}, 0);`,
  );

  built.players.forEach((p, idx) => {
    lines.push(
      `INSERT OR IGNORE INTO players (id, team_id, name, number, position_name, base_cost, spp, advancements, characteristic_reductions, niggling, missing_games, dead) VALUES (${q(`${teamId}-p${idx + 1}`)}, ${q(teamId)}, ${p.name === null ? "NULL" : q(p.name)}, ${n(p.number)}, ${q(p.positionName)}, ${p.baseCost}, ${p.spp}, ${q(JSON.stringify(p.advancements))}, ${q(JSON.stringify(p.characteristicReductions))}, ${p.niggling}, ${p.missingGames}, 0);`,
    );
  });

  summary.push(
    `  ${owner.handle.split(" ")[0]!.padEnd(9)} ${converted.displayName.padEnd(22)} ${def.name.padEnd(18)} ${built.players.length} players · CTV ${Math.round(built.ctv / 1000)}k · ${built.totalSpp} SPP`,
  );
});

// --- Sevens teams -------------------------------------------------------------
//
// The FUMBBL exports are all eleven-a-side squads, so a pair of 7s sides are
// drafted here from scratch, into the SEVENS league. Without them that league
// would be empty and the whole second half of the app invisible in the demo.
//
// They go through `buildRegistration` under the SEVENS ruleset, exactly as a
// coach registering at /teams/register would, so the seed cannot produce a
// Sevens team a human could not.

const SEVENS_SQUADS: {
  teamDef: string;
  displayName: string;
  owner: (typeof DEV_USERS)[keyof typeof DEV_USERS];
  /** positionName → count. Must be 7-11 players, max 4 of them not Linemen. */
  squad: Record<string, number>;
  rerolls: number;
}[] = [
  {
    teamDef: "Human",
    displayName: "Altdorf Sevens",
    owner: DEV_USERS.coachA,
    squad: { "Human Lineman": 5, Blitzer: 2 },
    rerolls: 1,
  },
  {
    teamDef: "Orc",
    displayName: "Gouged Eye Seven",
    owner: DEV_USERS.coachB,
    squad: { "Orc Lineman": 5, "Orc Blitzer": 2 },
    rerolls: 1,
  },
];

SEVENS_SQUADS.forEach((entry, i) => {
  const def = getTeam(entry.teamDef);
  if (!def) throw new Error(`No BB2025 team definition for "${entry.teamDef}".`);
  const engine = toEngineTeamDef(def);

  const players = Object.entries(entry.squad).flatMap(([positionName, count]) => {
    const pos = engine.players.find(
      (p) => p.name === positionName || p.position === positionName,
    );
    if (!pos) {
      throw new Error(`${entry.displayName}: "${positionName}" is not on the ${def.name} roster.`);
    }
    return Array.from({ length: count }, () => ({ positionName: pos.name }));
  });

  const built = buildRegistration(engine, {
    players,
    equipment: {
      rerolls: entry.rerolls,
      assistantCoaches: 0,
      cheerleaders: 0,
      apothecary: false,
    },
    treasury: 0,
    dedicatedFans: 1,
    style: "sevens",
  });
  if (!built.ok) {
    throw new Error(`${entry.displayName} is not a legal Sevens team: ${built.errors.join("; ")}`);
  }

  const teamId = `demo-sevens-${i + 1}`;
  lines.push(
    `INSERT OR IGNORE INTO teams (id, owner_id, team_def_name, display_name, treasury, rerolls, assistant_coaches, cheerleaders, apothecary, dedicated_fans, mode, style, competition_id, founded_ctv, retired) VALUES (${q(teamId)}, ${q(entry.owner.id)}, ${q(def.name)}, ${q(entry.displayName)}, 0, ${entry.rerolls}, 0, 0, 0, 1, 'league', 'sevens', ${q(SEVENS_LEAGUE_ID)}, ${built.ctv}, 0);`,
  );
  built.players.forEach((p, idx) => {
    lines.push(
      `INSERT OR IGNORE INTO players (id, team_id, name, number, position_name, base_cost, spp, advancements, characteristic_reductions, niggling, missing_games, dead) VALUES (${q(`${teamId}-p${idx + 1}`)}, ${q(teamId)}, ${p.name === null ? "NULL" : q(p.name)}, ${n(p.number)}, ${q(p.positionName)}, ${p.baseCost}, ${p.spp}, ${q(JSON.stringify(p.advancements))}, ${q(JSON.stringify(p.characteristicReductions))}, ${p.niggling}, ${p.missingGames}, 0);`,
    );
  });

  summary.push(
    `  ${entry.owner.handle.split(" ")[0]!.padEnd(9)} ${entry.displayName.padEnd(22)} ${def.name.padEnd(18)} ${built.players.length} players · CTV ${Math.round(built.ctv / 1000)}k · 7s`,
  );
});

// No matches: the league starts with everything still to play for.

const sql = lines.join("\n");
const dir = mkdtempSync(join(tmpdir(), "bc-seed-"));
const file = join(dir, "seed-demo.sql");
writeFileSync(file, sql);

console.log(
  `Seeding ${OWNERSHIP.length} coaches, ${FUMBBL_TEAMS.length} FUMBBL squads and ${SEVENS_SQUADS.length} Sevens sides across 2 leagues (no games played):\n`,
);
console.log(summary.join("\n"));
if (notes.length) {
  console.log("\nBB2025 roster limits differ from the BB2020 originals:");
  console.log(notes.join("\n"));
}

try {
  execFileSync("npx", ["wrangler", "d1", "execute", "bloodcobbler-db", "--local", "--file", file], {
    stdio: ["ignore", "ignore", "inherit"],
    env: { ...process.env, CI: "1" },
  });
  console.log("\nDone. Sign in at /login (DEV_AUTH=true) as any of the four personas.");
} catch {
  console.error("\nFailed. Apply migrations first: npm run db:migrate:local");
  process.exit(1);
}
