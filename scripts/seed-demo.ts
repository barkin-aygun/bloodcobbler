/**
 * DEV-ONLY demo seed for the LOCAL D1 database.
 *
 *   npm run db:seed:demo
 *
 * Builds an immediately-playable league loop around the four fixed DEV_AUTH
 * personas (see app/lib/auth/dev-users.ts):
 *   - the demo LEAGUE "Sunday Night Smashers", commissioned by Cyrus,
 *   - Coach A (Grishnak) owns "Da Green Machine" — entered in the league,
 *   - Coach B (Helga) owns "Reikland Reavers" — entered in the league,
 *   - a SCHEDULED fixture between them (file → confirm → commit),
 *   - one already-committed game so standings aren't empty (and can be edited).
 *
 * Idempotent: fixed ids + INSERT OR IGNORE, so re-running changes nothing. Local
 * only — shells out to `wrangler d1 execute --local`, never a remote database.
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

const C_LEAGUE = "demo-comp-league";
const T_A = "demo-team-a"; // Coach A's team
const T_B = "demo-team-b"; // Coach B's team
const M_DONE = "demo-match-done"; // pre-committed (initial standings)
const M_NEXT = "demo-match-next"; // scheduled (the loop to play)

const lines: string[] = ["PRAGMA defer_foreign_keys = true;"];

// --- Users (the four personas) ----------------------------------------------
const personas = [
  { u: DEV_USERS.admin, discord: "dev-admin" },
  { u: DEV_USERS.commissioner, discord: "dev-commish" },
  { u: DEV_USERS.coachA, discord: "dev-coach-a" },
  { u: DEV_USERS.coachB, discord: "dev-coach-b" },
];
for (const { u, discord } of personas) {
  lines.push(
    `INSERT OR IGNORE INTO users (id, handle, email, email_verified, role, discord_id) VALUES (${q(u.id)}, ${q(u.handle)}, ${q(u.email)}, 1, ${q(u.role)}, ${q(discord)});`,
  );
}

// --- The demo league, commissioned by Cyrus ---------------------------------
lines.push(
  `INSERT OR IGNORE INTO competitions (id, type, format, name, owner_id, status) VALUES (${q(C_LEAGUE)}, 'league', 'Round-robin', ${q("Sunday Night Smashers")}, ${q(DEV_USERS.commissioner.id)}, 'active');`,
  `INSERT OR IGNORE INTO competition_commissioners (competition_id, user_id) VALUES (${q(C_LEAGUE)}, ${q(DEV_USERS.commissioner.id)});`,
);

// --- Coach A's and Coach B's teams, both entered in the league --------------
const teamDefs = [
  { id: T_A, owner: DEV_USERS.coachA.id, def: "Orc", name: "Da Green Machine", rerolls: 2 },
  { id: T_B, owner: DEV_USERS.coachB.id, def: "Human", name: "Reikland Reavers", rerolls: 3 },
];
for (const t of teamDefs) {
  lines.push(
    `INSERT OR IGNORE INTO teams (id, owner_id, team_def_name, display_name, treasury, rerolls, assistant_coaches, cheerleaders, apothecary, competition_id) VALUES (${q(t.id)}, ${q(t.owner)}, ${q(t.def)}, ${q(t.name)}, 0, ${t.rerolls}, 0, 0, 0, ${q(C_LEAGUE)});`,
  );
  const ln = lineman(t.def);
  for (let n = 1; n <= 11; n++) {
    lines.push(
      `INSERT OR IGNORE INTO players (id, team_id, name, number, position_name, base_cost, spp) VALUES (${q(`${t.id}-p${n}`)}, ${q(t.id)}, NULL, ${n}, ${q(ln.name)}, ${ln.cost}, 0);`,
    );
  }
}

// --- Matches: one committed (standings), one scheduled (the loop) -----------
const matchRows: Array<[string, string, string, string, number | null, number | null, number]> = [
  [M_DONE, T_A, T_B, "committed", 2, 1, 1],
  [M_NEXT, T_A, T_B, "scheduled", null, null, 2],
];
for (const [id, home, away, state, hs, as, round] of matchRows) {
  const hsv = hs === null ? "NULL" : String(hs);
  const asv = as === null ? "NULL" : String(as);
  lines.push(
    `INSERT OR IGNORE INTO matches (id, competition_id, home_team_id, away_team_id, state, home_score, away_score, round) VALUES (${q(id)}, ${q(C_LEAGUE)}, ${q(home)}, ${q(away)}, ${q(state)}, ${hsv}, ${asv}, ${round});`,
  );
}

const sql = lines.join("\n");
const dir = mkdtempSync(join(tmpdir(), "bc-seed-"));
const file = join(dir, "seed-demo.sql");
writeFileSync(file, sql);

console.log("Seeding the demo league, teams, and fixtures into local D1…");
try {
  execFileSync(
    "npx",
    ["wrangler", "d1", "execute", "bloodcobbler-db", "--local", "--file", file],
    { stdio: "inherit", env: { ...process.env, CI: "1" } },
  );
  console.log(
    "\nDone. Open /login (DEV_AUTH=true) and sign in as Coach A to file the scheduled game,\n" +
      "Coach B to confirm it, then Commissioner to edit a committed result.",
  );
} catch {
  console.error(
    "\nFailed. Make sure migrations are applied first: npm run db:migrate:local",
  );
  process.exit(1);
}
