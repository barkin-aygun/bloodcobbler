/**
 * DEV-ONLY demo seed for the LOCAL D1 database.
 *
 *   npm run db:seed:demo
 *
 * Four accounts, two leagues, four teams:
 *
 *   Ada        admin, no teams          — sees everything, owns nothing
 *   Cyrus      commissions BOTH leagues — staff powers, no teams
 *   Grishnak   one team in each league
 *   Helga      one team in each league
 *
 * Two coaches with a side in each league is the smallest arrangement that shows
 * the whole app: a ladder with something on it, an opponent to challenge, and
 * the same coach appearing in both games without the leagues touching.
 *
 * The eleven-a-side squads are REAL teams exported from FUMBBL (see
 * app/data/fumbbl/README.md), so roster shapes are lived-in — a lineman with two
 * skills beside a star with none, niggles, a busted characteristic. The Sevens
 * pair are drafted from scratch, because every FUMBBL export is eleven-a-side.
 * Both go through `buildRegistration`, the same path a coach uses, so the seed
 * cannot create a team a human could not.
 *
 * NO games are played: every squad arrives already developed, which is exactly
 * the "register a team at any progression" case the league is built around.
 *
 * Re-runnable: it clears its own `demo-` rows first, so changing the layout here
 * and re-seeding actually applies. Local only.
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

// A league is addressed by its slug: /league/eternal and /league/sevens. The
// subdomain shorthand (sevens.localhost:5173) 301s onto the same paths.
const LEAGUES = {
  elevens: {
    id: "demo-eternal-league",
    name: "The Eternal League",
    slug: "eternal",
    style: "elevens" as const,
  },
  sevens: {
    id: "demo-sevens-league",
    name: "The Eternal Sevens",
    slug: "sevens",
    style: "sevens" as const,
  },
};

const lines: string[] = ["PRAGMA defer_foreign_keys = true;"];

// --- Clear the previous demo -------------------------------------------------
// Child rows first, so this works whether or not cascades are enforced. Users
// are left alone: their ids are fixed, and the dev login recreates them anyway.
lines.push(
  `DELETE FROM sevens_ceremonies WHERE team_id LIKE 'demo-%';`,
  `DELETE FROM advancement_rolls WHERE player_id IN (SELECT id FROM players WHERE team_id LIKE 'demo-%');`,
  `DELETE FROM player_appearances WHERE player_id IN (SELECT id FROM players WHERE team_id LIKE 'demo-%');`,
  `DELETE FROM match_events WHERE match_id IN (SELECT id FROM matches WHERE competition_id LIKE 'demo-%');`,
  `DELETE FROM matches WHERE competition_id LIKE 'demo-%';`,
  `DELETE FROM players WHERE team_id LIKE 'demo-%';`,
  `DELETE FROM teams WHERE id LIKE 'demo-%';`,
  `DELETE FROM competition_commissioners WHERE competition_id LIKE 'demo-%';`,
  `DELETE FROM competitions WHERE id LIKE 'demo-%';`,
);

// --- Accounts ----------------------------------------------------------------

const insertUser = (id: string, handle: string, email: string, role: string, discord: string) =>
  lines.push(
    `INSERT OR IGNORE INTO users (id, handle, email, email_verified, role, discord_id) VALUES (${q(id)}, ${q(handle)}, ${q(email)}, 1, ${q(role)}, ${q(discord)});`,
  );

insertUser(DEV_USERS.admin.id, DEV_USERS.admin.handle, DEV_USERS.admin.email, "admin", "dev-admin");
insertUser(DEV_USERS.commissioner.id, DEV_USERS.commissioner.handle, DEV_USERS.commissioner.email, "player", "dev-commish");
insertUser(DEV_USERS.coachA.id, DEV_USERS.coachA.handle, DEV_USERS.coachA.email, "player", "dev-coach-a");
insertUser(DEV_USERS.coachB.id, DEV_USERS.coachB.handle, DEV_USERS.coachB.email, "player", "dev-coach-b");
// The admin role is the one thing a re-run must repair if it drifted.
lines.push(`UPDATE users SET role = 'admin' WHERE id = ${q(DEV_USERS.admin.id)};`);

// --- Leagues -----------------------------------------------------------------
// Cyrus commissions both. Ownership is only an audit column; authority comes
// from the commissioner rows.

for (const league of Object.values(LEAGUES)) {
  lines.push(
    `INSERT INTO competitions (id, type, format, name, slug, style, owner_id, status) VALUES (${q(league.id)}, 'eternal', 'eternal', ${q(league.name)}, ${q(league.slug)}, ${q(league.style)}, ${q(DEV_USERS.commissioner.id)}, 'active');`,
    `INSERT INTO competition_commissioners (competition_id, user_id) VALUES (${q(league.id)}, ${q(DEV_USERS.commissioner.id)});`,
  );
}

const summary: string[] = [];
const notes: string[] = [];

function insertTeam(opts: {
  teamId: string;
  ownerId: string;
  teamDefName: string;
  displayName: string;
  leagueId: string;
  style: "elevens" | "sevens";
  treasury: number;
  rerolls: number;
  assistantCoaches: number;
  cheerleaders: number;
  apothecary: boolean;
  dedicatedFans: number;
  ctv: number;
  players: {
    name: string | null;
    number: number | null;
    positionName: string;
    baseCost: number;
    spp: number;
    advancements: unknown;
    characteristicReductions: unknown;
    niggling: number;
    missingGames: number;
  }[];
}) {
  lines.push(
    `INSERT INTO teams (id, owner_id, team_def_name, display_name, treasury, rerolls, assistant_coaches, cheerleaders, apothecary, dedicated_fans, mode, style, competition_id, founded_ctv, retired) VALUES (${q(opts.teamId)}, ${q(opts.ownerId)}, ${q(opts.teamDefName)}, ${q(opts.displayName)}, ${opts.treasury}, ${opts.rerolls}, ${opts.assistantCoaches}, ${opts.cheerleaders}, ${opts.apothecary ? 1 : 0}, ${opts.dedicatedFans}, 'league', ${q(opts.style)}, ${q(opts.leagueId)}, ${opts.ctv}, 0);`,
  );
  opts.players.forEach((p, idx) => {
    lines.push(
      `INSERT INTO players (id, team_id, name, number, position_name, base_cost, spp, advancements, characteristic_reductions, niggling, missing_games, dead) VALUES (${q(`${opts.teamId}-p${idx + 1}`)}, ${q(opts.teamId)}, ${p.name === null ? "NULL" : q(p.name)}, ${n(p.number)}, ${q(p.positionName)}, ${p.baseCost}, ${p.spp}, ${q(JSON.stringify(p.advancements))}, ${q(JSON.stringify(p.characteristicReductions))}, ${p.niggling}, ${p.missingGames}, 0);`,
    );
  });
}

// --- Eleven-a-side: one FUMBBL squad each ------------------------------------

const ELEVENS_OWNERS = [DEV_USERS.coachA, DEV_USERS.coachB];

ELEVENS_OWNERS.forEach((owner, i) => {
  const raw = FUMBBL_TEAMS[i];
  if (!raw) throw new Error(`Need at least ${ELEVENS_OWNERS.length} vendored FUMBBL teams.`);
  const def = getTeam(raw.roster.name);
  if (!def) throw new Error(`No BB2025 team definition for "${raw.roster.name}".`);

  const converted = toRegistration(raw, def);
  if (converted.unresolved.length) {
    throw new Error(`${raw.name}: could not map ${converted.unresolved.join(", ")}`);
  }
  const built = buildRegistration(toEngineTeamDef(def), converted.registration);
  if (!built.ok) {
    throw new Error(`${raw.name} is not a legal BB2025 team: ${built.errors.join("; ")}`);
  }
  for (const note of converted.adjustments) notes.push(`  ${raw.name}: ${note}`);

  const eq = converted.registration.equipment;
  insertTeam({
    teamId: `demo-team-${i + 1}`,
    ownerId: owner.id,
    teamDefName: def.name,
    displayName: converted.displayName,
    leagueId: LEAGUES.elevens.id,
    style: "elevens",
    treasury: converted.registration.treasury,
    rerolls: eq.rerolls,
    assistantCoaches: eq.assistantCoaches,
    cheerleaders: eq.cheerleaders,
    apothecary: eq.apothecary,
    dedicatedFans: converted.registration.dedicatedFans,
    ctv: built.ctv,
    players: built.players,
  });

  summary.push(
    `  ${owner.handle.split(" ")[0]!.padEnd(9)} ${converted.displayName.padEnd(22)} ${def.name.padEnd(16)} 11s · ${built.players.length} players · CTV ${Math.round(built.ctv / 1000)}k`,
  );
});

// --- Sevens: one drafted side each -------------------------------------------

const SEVENS_SQUADS: {
  teamDef: string;
  displayName: string;
  owner: (typeof DEV_USERS)[keyof typeof DEV_USERS];
  /** positionName → count. 7-11 players, at most 4 of them not Linemen. */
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
    equipment: { rerolls: entry.rerolls, assistantCoaches: 0, cheerleaders: 0, apothecary: false, dedicatedFans: 1 },
    treasury: 0,
    dedicatedFans: 1,
    style: "sevens",
  });
  if (!built.ok) {
    throw new Error(`${entry.displayName} is not a legal Sevens team: ${built.errors.join("; ")}`);
  }

  insertTeam({
    teamId: `demo-sevens-${i + 1}`,
    ownerId: entry.owner.id,
    teamDefName: def.name,
    displayName: entry.displayName,
    leagueId: LEAGUES.sevens.id,
    style: "sevens",
    treasury: 0,
    rerolls: entry.rerolls,
    assistantCoaches: 0,
    cheerleaders: 0,
    apothecary: false,
    dedicatedFans: 1,
    ctv: built.ctv,
    players: built.players,
  });

  summary.push(
    `  ${entry.owner.handle.split(" ")[0]!.padEnd(9)} ${entry.displayName.padEnd(22)} ${def.name.padEnd(16)} 7s  · ${built.players.length} players · CTV ${Math.round(built.ctv / 1000)}k`,
  );
});

const sql = lines.join("\n");
const dir = mkdtempSync(join(tmpdir(), "bc-seed-"));
const file = join(dir, "seed-demo.sql");
writeFileSync(file, sql);

console.log("Seeding 4 accounts, 2 leagues, 4 teams (no games played):\n");
console.log(`  Ada       admin, no teams`);
console.log(`  Cyrus     commissioner of both leagues, no teams\n`);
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
  console.log(`
Done.
  http://localhost:5173/league/${LEAGUES.elevens.slug}   ${LEAGUES.elevens.name} (11s)
  http://localhost:5173/league/${LEAGUES.sevens.slug}    ${LEAGUES.sevens.name} (7s)

Sign in at /login and pick a persona.`);
} catch {
  console.error("\nFailed. Apply migrations first: npm run db:migrate:local");
  process.exit(1);
}
