/**
 * DEV-ONLY demo seed for the LOCAL D1 database.
 *
 *   npm run db:seed:demo
 *
 * Builds a rich, reproducible community around the four fixed DEV_AUTH personas:
 *   - Ada (admin), Cyrus (commissioner) — kept as-is.
 *   - 20 COACH accounts, each with TWO teams (one league/drafted, one
 *     tournament/matched-play). Grishnak (Coach A) and Helga (Coach B) are the
 *     first two of the 20 so those personas have rich data; the rest are
 *     generated with stable ids (seed-coach-01…18).
 *   - One LEAGUE with two divisions of 8 (16 coaches' LEAGUE teams), in a current
 *     season. Tournament A (8) + Tournament B (6) use coaches' TOURNAMENT teams —
 *     never a drafted league team (BB2025). Cyrus commissions all three.
 *   - A few committed fixtures (+ a scheduled one between Grishnak & Helga) so
 *     standings/stats have data and the file→confirm loop still works.
 *
 * Selections are DETERMINISTIC (fixed picks). Idempotent: fixed ids + INSERT OR
 * IGNORE. Local only — shells out to `wrangler d1 execute --local`.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DEV_USERS } from "../app/lib/auth/dev-users.ts";
import { getTeam, listTeamNames } from "../app/data/schema.ts";
import { TEAM_NAMES } from "../app/lib/names.ts";

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const RACES = listTeamNames(); // 31 valid team-definition names

/** The 11-lineman roster (name + cost) for a team definition (falls back to p0). */
function lineman(teamDefName: string): { name: string; cost: number } {
  const def = getTeam(teamDefName);
  const p = def?.players.find((pp) => pp.position === "Lineman") ?? def?.players[0];
  if (!p) throw new Error(`No positions for team def "${teamDefName}"`);
  return { name: p.name, cost: p.cost };
}

const C_LEAGUE = "demo-comp-league";
const C_TOUR_A = "demo-comp-tour-a";
const C_TOUR_B = "demo-comp-tour-b";
const S1 = "demo-season-1";
const D1 = "demo-div-1";
const D2 = "demo-div-2";

// --- The 20 coaches (Grishnak & Helga first) --------------------------------
interface Coach { id: string; handle: string; email: string; discord: string }
const coaches: Coach[] = [
  { id: DEV_USERS.coachA.id, handle: DEV_USERS.coachA.handle, email: DEV_USERS.coachA.email, discord: "dev-coach-a" },
  { id: DEV_USERS.coachB.id, handle: DEV_USERS.coachB.handle, email: DEV_USERS.coachB.email, discord: "dev-coach-b" },
];
for (let n = 1; n <= 18; n++) {
  const id = `seed-coach-${String(n).padStart(2, "0")}`;
  coaches.push({ id, handle: `Coach ${String(n).padStart(2, "0")}`, email: `${id}@bloodcobbler.local`, discord: `seed-coach-${n}` });
}

const lines: string[] = ["PRAGMA defer_foreign_keys = true;"];

const insertUser = (id: string, handle: string, email: string, role: string, discord: string) =>
  lines.push(`INSERT OR IGNORE INTO users (id, handle, email, email_verified, role, discord_id) VALUES (${q(id)}, ${q(handle)}, ${q(email)}, 1, ${q(role)}, ${q(discord)});`);

// Admin + commissioner personas.
insertUser(DEV_USERS.admin.id, DEV_USERS.admin.handle, DEV_USERS.admin.email, "admin", "dev-admin");
insertUser(DEV_USERS.commissioner.id, DEV_USERS.commissioner.handle, DEV_USERS.commissioner.email, "player", "dev-commish");
// 20 coaches.
for (const c of coaches) insertUser(c.id, c.handle, c.email, "player", c.discord);

// --- Competitions (Cyrus commissions all three) -----------------------------
const COMMISH = DEV_USERS.commissioner.id;
lines.push(
  `INSERT OR IGNORE INTO competitions (id, type, format, name, owner_id, status) VALUES (${q(C_LEAGUE)}, 'league', 'League', ${q("Sunday Night Smashers")}, ${q(COMMISH)}, 'active');`,
  `INSERT OR IGNORE INTO competitions (id, type, format, name, owner_id, status, settings) VALUES (${q(C_TOUR_A)}, 'tournament', 'Tournament', ${q("Autumn Blood Cup")}, ${q(COMMISH)}, 'active', '{"tvCap":1150000}');`,
  `INSERT OR IGNORE INTO competitions (id, type, format, name, owner_id, status, settings) VALUES (${q(C_TOUR_B)}, 'tournament', 'Tournament', ${q("Midwinter Mayhem")}, ${q(COMMISH)}, 'active', '{"tvCap":1150000}');`,
);
for (const cid of [C_LEAGUE, C_TOUR_A, C_TOUR_B]) {
  lines.push(`INSERT OR IGNORE INTO competition_commissioners (competition_id, user_id) VALUES (${q(cid)}, ${q(COMMISH)});`);
}

// Season + divisions for the league.
lines.push(
  `INSERT OR IGNORE INTO seasons (id, competition_id, name, sort_order, is_current) VALUES (${q(S1)}, ${q(C_LEAGUE)}, ${q("Season 1")}, 0, 1);`,
  `INSERT OR IGNORE INTO divisions (id, competition_id, name, sort_order, season_id) VALUES (${q(D1)}, ${q(C_LEAGUE)}, ${q("Division 1")}, 0, ${q(S1)});`,
  `INSERT OR IGNORE INTO divisions (id, competition_id, name, sort_order, season_id) VALUES (${q(D2)}, ${q(C_LEAGUE)}, ${q("Division 2")}, 1, ${q(S1)});`,
);

// --- Deterministic tournament selection -------------------------------------
// Tour A (8): the 4 coaches NOT in the league (16..19) + league coaches 0..3.
// Tour B (6): league coaches 4..9. (All use their TOURNAMENT team.)
const tourCompByCoach = new Map<number, string>();
for (const i of [16, 17, 18, 19, 0, 1, 2, 3]) tourCompByCoach.set(i, C_TOUR_A);
for (const i of [4, 5, 6, 7, 8, 9]) tourCompByCoach.set(i, C_TOUR_B);

// --- Teams (2 per coach) + players ------------------------------------------
const leagueTeamId = (i: number) => (i === 0 ? "demo-team-a" : i === 1 ? "demo-team-b" : `${coaches[i]!.id}-league`);
const tourTeamId = (i: number) => (i === 0 ? "demo-team-a-t" : i === 1 ? "demo-team-b-t" : `${coaches[i]!.id}-tourney`);

function insertTeam(id: string, ownerId: string, def: string, name: string, mode: string, competitionId: string | null, divisionId: string | null) {
  const comp = competitionId ? q(competitionId) : "NULL";
  const div = divisionId ? q(divisionId) : "NULL";
  lines.push(
    `INSERT OR IGNORE INTO teams (id, owner_id, team_def_name, display_name, treasury, rerolls, mode, competition_id, division_id) VALUES (${q(id)}, ${q(ownerId)}, ${q(def)}, ${q(name)}, 0, 2, ${q(mode)}, ${comp}, ${div});`,
  );
  const ln = lineman(def);
  for (let n = 1; n <= 11; n++) {
    lines.push(`INSERT OR IGNORE INTO players (id, team_id, name, number, position_name, base_cost, spp) VALUES (${q(`${id}-p${n}`)}, ${q(id)}, NULL, ${n}, ${q(ln.name)}, ${ln.cost}, 0);`);
  }
}

for (let i = 0; i < coaches.length; i++) {
  const coach = coaches[i]!;
  const leagueRace = i === 0 ? "Orc" : i === 1 ? "Human" : RACES[i % RACES.length]!;
  const tourRace = RACES[(i + 15) % RACES.length]!;
  const leagueName = i === 0 ? "Da Green Machine" : i === 1 ? "Reikland Reavers" : TEAM_NAMES[i % TEAM_NAMES.length]!;
  const tourName = TEAM_NAMES[(i + 20) % TEAM_NAMES.length]!;

  // League team: first 16 coaches enter the league (8 per division); rest free.
  const inLeague = i < 16;
  const divisionId = inLeague ? (i < 8 ? D1 : D2) : null;
  insertTeam(leagueTeamId(i), coach.id, leagueRace, leagueName, "league", inLeague ? C_LEAGUE : null, divisionId);

  // Tournament team: entered into its assigned tournament (or free agent).
  const tourComp = tourCompByCoach.get(i) ?? null;
  insertTeam(tourTeamId(i), coach.id, tourRace, tourName, "tournament", tourComp, null);
}

// --- Fixtures (light; committed for standings + one scheduled for the loop) --
type M = [string, string, string | null, string, string, string, number | null, number | null, number];
const matchRows: M[] = [
  // League (Season 1) — Grishnak vs Helga keeps the README loop working.
  ["demo-match-done", C_LEAGUE, S1, leagueTeamId(0), leagueTeamId(1), "committed", 2, 1, 1],
  ["demo-match-next", C_LEAGUE, S1, leagueTeamId(0), leagueTeamId(1), "scheduled", null, null, 2],
  ["demo-match-d1-2", C_LEAGUE, S1, leagueTeamId(2), leagueTeamId(3), "committed", 1, 0, 1],
  ["demo-match-d2-1", C_LEAGUE, S1, leagueTeamId(8), leagueTeamId(9), "committed", 3, 2, 1],
  // Tournament A (no season) — a couple of committed results.
  ["demo-match-ta-1", C_TOUR_A, null, tourTeamId(16), tourTeamId(17), "committed", 2, 0, 1],
  ["demo-match-ta-2", C_TOUR_A, null, tourTeamId(0), tourTeamId(1), "committed", 1, 1, 1],
];
for (const [id, comp, season, home, away, state, hs, as, round] of matchRows) {
  const seasonCol = season ? q(season) : "NULL";
  const hsv = hs === null ? "NULL" : String(hs);
  const asv = as === null ? "NULL" : String(as);
  lines.push(
    `INSERT OR IGNORE INTO matches (id, competition_id, season_id, home_team_id, away_team_id, state, home_score, away_score, round) VALUES (${q(id)}, ${q(comp)}, ${seasonCol}, ${q(home)}, ${q(away)}, ${q(state)}, ${hsv}, ${asv}, ${round});`,
  );
}

const sql = lines.join("\n");
const dir = mkdtempSync(join(tmpdir(), "bc-seed-"));
const file = join(dir, "seed-demo.sql");
writeFileSync(file, sql);

console.log("Seeding 20 coaches, 40 teams, 1 league (2×8) + 2 tournaments into local D1…");
try {
  execFileSync("npx", ["wrangler", "d1", "execute", "bloodcobbler-db", "--local", "--file", file], { stdio: "inherit", env: { ...process.env, CI: "1" } });
  console.log("\nDone. Sign in at /login (DEV_AUTH=true) as Coach A / Coach B / Commissioner / Admin.");
} catch {
  console.error("\nFailed. Apply migrations first: npm run db:migrate:local");
  process.exit(1);
}
