/**
 * DEV-ONLY demo seed for the LOCAL D1 database.
 *
 *   npm run db:seed:demo
 *
 * Inserts a couple of sample leagues/tournaments, teams (owned by the stable
 * DEV_AUTH users so "My Teams" / "My Tournaments" populate when you sign in via
 * the dev shim), rosters, and a few committed results so standings render.
 *
 * Idempotent: every row has a fixed id and is inserted with INSERT OR IGNORE, so
 * re-running changes nothing. Local only — shells out to `wrangler d1 execute
 * --local` and never touches a remote database.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DEV_USERS } from "../app/lib/auth/dev-users.ts";
import { getTeam } from "../app/data/schema.ts";

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** The 11-lineman roster (name + cost) for a given team definition. */
function lineman(teamDefName: string): { name: string; cost: number } {
  const def = getTeam(teamDefName);
  const p = def?.players.find((pp) => pp.position === "Lineman") ?? def?.players[0];
  if (!p) throw new Error(`No positions for team def "${teamDefName}"`);
  return { name: p.name, cost: p.cost };
}

const BOB = "demo-user-bob";
const C_LEAGUE = "demo-comp-league";
const C_CUP = "demo-comp-cup";
const T_GREEN = "demo-team-green";
const T_REAVERS = "demo-team-reavers";
const T_FREE = "demo-team-free";
const T_CUP_A = "demo-team-cup-a";
const T_CUP_B = "demo-team-cup-b";

const lines: string[] = ["PRAGMA defer_foreign_keys = true;"];

// --- Users -------------------------------------------------------------------
const userRows: Array<[string, string, string, string, string]> = [
  [DEV_USERS.admin.id, DEV_USERS.admin.handle, DEV_USERS.admin.email, DEV_USERS.admin.role, "dev-admin"],
  [DEV_USERS.player.id, DEV_USERS.player.handle, DEV_USERS.player.email, DEV_USERS.player.role, "dev-player"],
  [BOB, "Bob Blockington", "demo-bob@bloodcobbler.local", "player", "demo-bob"],
];
for (const [id, handle, email, role, discord] of userRows) {
  lines.push(
    `INSERT OR IGNORE INTO users (id, handle, email, email_verified, role, discord_id) VALUES (${q(id)}, ${q(handle)}, ${q(email)}, 1, ${q(role)}, ${q(discord)});`,
  );
}

// --- Competitions ------------------------------------------------------------
lines.push(
  `INSERT OR IGNORE INTO competitions (id, type, format, name, owner_id, status) VALUES (${q(C_LEAGUE)}, 'league', 'Round-robin', ${q("Sunday Night Smashers")}, ${q(DEV_USERS.admin.id)}, 'active');`,
  `INSERT OR IGNORE INTO competitions (id, type, format, name, owner_id, status) VALUES (${q(C_CUP)}, 'tournament', 'Single round-robin', ${q("Autumn Blood Cup")}, ${q(DEV_USERS.admin.id)}, 'active');`,
);

// --- Commissioner grants (dev-admin runs both) -------------------------------
for (const c of [C_LEAGUE, C_CUP]) {
  lines.push(
    `INSERT OR IGNORE INTO competition_commissioners (competition_id, user_id) VALUES (${q(c)}, ${q(DEV_USERS.admin.id)});`,
  );
}

// --- Teams -------------------------------------------------------------------
const teamDefs: Array<{
  id: string;
  owner: string;
  def: string;
  name: string;
  comp: string | null;
  rerolls: number;
}> = [
  { id: T_GREEN, owner: DEV_USERS.player.id, def: "Orc", name: "Da Green Machine", comp: C_LEAGUE, rerolls: 2 },
  { id: T_REAVERS, owner: BOB, def: "Human", name: "Reikland Reavers", comp: C_LEAGUE, rerolls: 3 },
  { id: T_FREE, owner: DEV_USERS.player.id, def: "Orc", name: "Practice Squad", comp: null, rerolls: 1 },
  { id: T_CUP_A, owner: DEV_USERS.admin.id, def: "Human", name: "Altdorf Acolytes", comp: C_CUP, rerolls: 2 },
  { id: T_CUP_B, owner: BOB, def: "Orc", name: "Gouged Eye", comp: C_CUP, rerolls: 2 },
];
for (const t of teamDefs) {
  const comp = t.comp ? q(t.comp) : "NULL";
  lines.push(
    `INSERT OR IGNORE INTO teams (id, owner_id, team_def_name, display_name, treasury, rerolls, assistant_coaches, cheerleaders, apothecary, competition_id) VALUES (${q(t.id)}, ${q(t.owner)}, ${q(t.def)}, ${q(t.name)}, 0, ${t.rerolls}, 0, 0, 0, ${comp});`,
  );
  // 11 linemen so CTV and the roster table are meaningful.
  const ln = lineman(t.def);
  for (let n = 1; n <= 11; n++) {
    lines.push(
      `INSERT OR IGNORE INTO players (id, team_id, name, number, position_name, base_cost, spp) VALUES (${q(`${t.id}-p${n}`)}, ${q(t.id)}, NULL, ${n}, ${q(ln.name)}, ${ln.cost}, 0);`,
    );
  }
}

// --- Matches (committed → standings; one scheduled fixture) ------------------
const matchRows: Array<[string, string, string, string, string, number | null, number | null, number]> = [
  ["demo-match-1", C_LEAGUE, T_GREEN, T_REAVERS, "committed", 2, 1, 1],
  ["demo-match-2", C_LEAGUE, T_REAVERS, T_GREEN, "committed", 1, 1, 2],
  ["demo-match-3", C_LEAGUE, T_GREEN, T_REAVERS, "scheduled", null, null, 3],
];
for (const [id, comp, home, away, state, hs, as, round] of matchRows) {
  const hsv = hs === null ? "NULL" : String(hs);
  const asv = as === null ? "NULL" : String(as);
  lines.push(
    `INSERT OR IGNORE INTO matches (id, competition_id, home_team_id, away_team_id, state, home_score, away_score, round) VALUES (${q(id)}, ${q(comp)}, ${q(home)}, ${q(away)}, ${q(state)}, ${hsv}, ${asv}, ${round});`,
  );
}

const sql = lines.join("\n");
const dir = mkdtempSync(join(tmpdir(), "bc-seed-"));
const file = join(dir, "seed-demo.sql");
writeFileSync(file, sql);

console.log("Seeding demo leagues, tournaments, teams, and results into local D1…");
try {
  execFileSync(
    "npx",
    ["wrangler", "d1", "execute", "bloodcobbler-db", "--local", "--file", file],
    { stdio: "inherit", env: { ...process.env, CI: "1" } },
  );
  console.log(
    "\nDone. Sign in at /login via the dev shim (DEV_AUTH=true) as 'player' to see My Teams / My Tournaments.",
  );
} catch {
  console.error(
    "\nFailed. Make sure migrations are applied first: npm run db:migrate:local",
  );
  process.exit(1);
}
