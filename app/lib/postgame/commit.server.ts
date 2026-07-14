/**
 * Server side of the confirm-to-commit flow (the ONLY place rosters mutate).
 *
 *  - `fileReport` STAGES a report: it validates it through the rules engine,
 *    appends the raw events to the append-only log, and moves the match to
 *    `awaiting_confirm`. No player SPP/advancements/injuries change yet.
 *  - `commitMatch` reconstructs the report from its events, recomputes the plan
 *    authoritatively, and applies every roster + treasury change in a single
 *    `db.batch()` transaction, moving the match to `committed`.
 *
 * Authorization is the caller's job (see app/lib/authz); this module assumes the
 * action already checked canEditMatch / canConfirmMatch.
 */
import { eq, inArray } from "drizzle-orm";

import type { Db } from "~/lib/db/index.ts";
import { MATCH_EVENT_TYPES, EVENT_SCHEMA_VERSION } from "~/lib/db/events.ts";
import { matchEvents, matches, players, teams } from "~/lib/db/schema.ts";
import type { Match, Player } from "~/lib/db/schema.ts";
import {
  buildCommitPlan,
  reportFromEvents,
  reportToEvents,
  type PlayerState,
  type ReportInput,
  type StagedEvent,
} from "~/lib/postgame/report.ts";

/** Load both teams' players (the wizard roster + the commit input). */
export async function loadMatchPlayers(db: Db, match: Match): Promise<Player[]> {
  return db
    .select()
    .from(players)
    .where(inArray(players.teamId, [match.homeTeamId, match.awayTeamId]));
}

function toState(p: Player): PlayerState {
  return {
    id: p.id,
    teamId: p.teamId,
    spp: p.spp,
    advancements: p.advancements,
  };
}

export interface FileResult {
  ok: boolean;
  errors: string[];
}

/**
 * Validate and stage a report. Returns errors WITHOUT writing anything if the
 * report is not legal (unaffordable advancement, missing lasting-injury die, …).
 */
export async function fileReport(
  db: Db,
  match: Match,
  report: ReportInput,
  userId: string,
): Promise<FileResult> {
  const roster = await loadMatchPlayers(db, match);
  const plan = buildCommitPlan(roster.map(toState), report);
  if (plan.errors.length) return { ok: false, errors: plan.errors };

  const staged = reportToEvents(report);
  const rows = staged.map((e, i) => ({
    matchId: match.id,
    clientEventId: `${match.id}-e${i}`, // stable ⇒ re-submit is idempotent
    schemaVersion: EVENT_SCHEMA_VERSION,
    type: e.type,
    actorId: userId,
    playerId: e.playerId,
    payload: e.payload,
  }));

  await db.batch([
    db.insert(matchEvents).values(rows).onConflictDoNothing(),
    db
      .update(matches)
      .set({
        state: "awaiting_confirm",
        homeScore: report.homeScore,
        awayScore: report.awayScore,
        filedById: userId,
        updatedAt: new Date(),
      })
      .where(eq(matches.id, match.id)),
  ]);

  return { ok: true, errors: [] };
}

/** Read the staged events for a match (for reconstruction / display). */
export async function readStagedEvents(
  db: Db,
  matchId: string,
): Promise<StagedEvent[]> {
  const rows = await db
    .select({
      type: matchEvents.type,
      playerId: matchEvents.playerId,
      payload: matchEvents.payload,
    })
    .from(matchEvents)
    .where(eq(matchEvents.matchId, matchId));
  return rows.map((r) => ({
    type: r.type,
    playerId: r.playerId,
    payload: r.payload,
  }));
}

export interface CommitResult {
  ok: boolean;
  errors: string[];
}

/**
 * Apply a staged report to both rosters and treasuries in one transaction, then
 * mark the match committed. Recomputes the plan from the stored events so the
 * engine — not the client — has the final say.
 */
export async function commitMatch(
  db: Db,
  match: Match,
  userId: string,
): Promise<CommitResult> {
  const events = await readStagedEvents(db, match.id);
  const report = reportFromEvents(events, {
    homeTeamId: match.homeTeamId,
    awayTeamId: match.awayTeamId,
  });

  const roster = await loadMatchPlayers(db, match);
  const byId = new Map(roster.map((p) => [p.id, p]));
  const plan = buildCommitPlan(roster.map(toState), report);
  if (plan.errors.length) return { ok: false, errors: plan.errors };

  const teamRows = await db
    .select({ id: teams.id, treasury: teams.treasury })
    .from(teams)
    .where(inArray(teams.id, [match.homeTeamId, match.awayTeamId]));
  const treasuryById = new Map(teamRows.map((t) => [t.id, t.treasury]));

  const statements = [];

  for (const u of plan.playerUpdates) {
    const cur = byId.get(u.playerId);
    if (!cur) continue;
    statements.push(
      db
        .update(players)
        .set({
          spp: cur.spp + u.sppGained,
          advancements: [...cur.advancements, ...u.newAdvancements],
          missingGames: cur.missingGames + u.missingGamesDelta,
          niggling: cur.niggling + u.nigglingDelta,
          characteristicReductions: [
            ...cur.characteristicReductions,
            ...u.characteristicReductions,
          ],
          dead: cur.dead || u.dead,
          updatedAt: new Date(),
        })
        .where(eq(players.id, u.playerId)),
    );
  }

  for (const t of plan.teamUpdates) {
    const cur = treasuryById.get(t.teamId) ?? 0;
    statements.push(
      db
        .update(teams)
        .set({ treasury: cur + t.winningsGold, updatedAt: new Date() })
        .where(eq(teams.id, t.teamId)),
    );
  }

  statements.push(
    db.insert(matchEvents).values({
      matchId: match.id,
      clientEventId: `${match.id}-committed`,
      schemaVersion: EVENT_SCHEMA_VERSION,
      type: MATCH_EVENT_TYPES.resultConfirmed,
      actorId: userId,
      playerId: null,
      payload: {},
    }).onConflictDoNothing(),
    db
      .update(matches)
      .set({
        state: "committed",
        confirmedById: userId,
        updatedAt: new Date(),
      })
      .where(eq(matches.id, match.id)),
  );

  // D1 batch = one atomic transaction: rosters + treasuries + match state.
  await db.batch(statements as [(typeof statements)[number], ...typeof statements]);
  return { ok: true, errors: [] };
}
