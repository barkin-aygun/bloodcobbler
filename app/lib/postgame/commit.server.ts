/**
 * Server side of the confirm-to-commit flow (the ONLY place rosters mutate).
 *
 *  - `stageReport` — a coach files: validate through the engine, write the raw
 *    events, move to `awaiting_confirm`. No roster/treasury change yet.
 *  - `confirmStaged` — the opponent (or staff) confirms a staged report: the
 *    engine recomputes the plan and applies every change in one `db.batch()`,
 *    moving to `committed`. The applied plan is stored so it can be reversed.
 *  - `overrideCommit` — a commissioner/admin files AND commits directly
 *    (pre-commit override, no opponent confirmation needed).
 *  - `editCommitted` — a commissioner/admin corrects a COMMITTED result: the
 *    previously-applied plan is REVERSED and the amended plan applied, atomically.
 *
 * Authorization is the caller's job (see app/lib/authz); this module assumes the
 * action already checked canEditMatch / canConfirmMatch / canManageCompetition.
 */
import { and, desc, eq, gt, inArray, ne, or } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";

import { insertGroups } from "~/lib/db/bulk.ts";

import type { Db } from "~/lib/db/index.ts";
import { MATCH_EVENT_TYPES, EVENT_SCHEMA_VERSION } from "~/lib/db/events.ts";
import { matchEvents, matches, players, teams } from "~/lib/db/schema.ts";
import type { Match, Player } from "~/lib/db/schema.ts";
import type { TeamStyle } from "~/lib/rules/index.ts";
import { winningsGold } from "~/lib/winnings.ts";
import { playedInGame } from "~/lib/stat-events.ts";
import { playerLabel } from "~/lib/players.ts";
import { playerAppearances } from "~/lib/db/schema/features.ts";
import { grandfatherSppDeltas, isOverBudget } from "~/lib/postgame/cascade.ts";
import {
  applyUpdate,
  buildCommitPlan,
  deriveScores,
  reportFromEvents,
  reportToEvents,
  reverseUpdate,
  type CommitPlan,
  type DevState,
  type PlayerState,
  type ReportInput,
  type StagedEvent,
} from "~/lib/postgame/report.ts";

type Stmt = BatchItem<"sqlite">;

/** Load both teams' players (the wizard roster + the commit input). */
export async function loadMatchPlayers(db: Db, match: Match): Promise<Player[]> {
  return db
    .select()
    .from(players)
    .where(inArray(players.teamId, [match.homeTeamId, match.awayTeamId]));
}

function toPlayerState(p: Player | { id: string; teamId: string } & DevState): PlayerState {
  return { id: p.id, teamId: p.teamId, spp: p.spp, advancements: p.advancements };
}

function toDevState(p: Player): DevState {
  return {
    spp: p.spp,
    advancements: p.advancements,
    missingGames: p.missingGames,
    niggling: p.niggling,
    characteristicReductions: p.characteristicReductions,
    dead: p.dead,
    departed: p.departed,
  };
}

/**
 * The style a match is played at. A match is style-pure by construction (the
 * challenge screen only ever offers same-style opponents), so the home team's
 * style is the match's style.
 */
async function matchStyle(db: Db, match: Match): Promise<TeamStyle> {
  const [home] = await db
    .select({ style: teams.style })
    .from(teams)
    .where(eq(teams.id, match.homeTeamId));
  return home?.style ?? "elevens";
}

/** Read the events for a match (for reconstruction / display). */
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
  return rows.map((r) => ({ type: r.type, playerId: r.playerId, payload: r.payload }));
}

/** Is this the latest committed game in its competition touching either team? */
export async function isLatestCommittedGame(db: Db, match: Match): Promise<boolean> {
  const later = await db
    .select({ id: matches.id })
    .from(matches)
    .where(
      and(
        eq(matches.competitionId, match.competitionId),
        eq(matches.state, "committed"),
        ne(matches.id, match.id),
        gt(matches.updatedAt, match.updatedAt),
        or(
          inArray(matches.homeTeamId, [match.homeTeamId, match.awayTeamId]),
          inArray(matches.awayTeamId, [match.homeTeamId, match.awayTeamId]),
        ),
      ),
    );
  return later.length === 0;
}

/** The most recently stored applied plan for a match (for reversal/cascade). */
export async function readCommitPlan(
  db: Db,
  matchId: string,
): Promise<CommitPlan | null> {
  const rows = await db
    .select({ payload: matchEvents.payload })
    .from(matchEvents)
    .where(
      and(
        eq(matchEvents.matchId, matchId),
        eq(matchEvents.type, MATCH_EVENT_TYPES.commitPlan),
      ),
    )
    .orderBy(desc(matchEvents.createdAt));
  const plan = rows[0]?.payload as { plan?: CommitPlan } | undefined;
  return plan?.plan ?? null;
}

export interface FileResult {
  ok: boolean;
  errors: string[];
  /** Non-fatal notes (e.g. grandfathered players now over-budget). */
  warnings?: string[];
}

/** Coach files: validate + stage as awaiting_confirm (no roster change). */
export async function stageReport(
  db: Db,
  match: Match,
  report: ReportInput,
  userId: string,
): Promise<FileResult> {
  const roster = await loadMatchPlayers(db, match);
  // Score is derived from touchdown attributions — never a separate input.
  Object.assign(report, deriveScores(roster, report));
  // The style is read from the teams here rather than trusted from the caller,
  // so no route can file a Sevens game as an eleven-a-side one (which would
  // silently bank SPP that Sevens players must never earn).
  report.style = await matchStyle(db, match);
  const plan = buildCommitPlan(roster.map(toPlayerState), report);
  if (plan.errors.length) return { ok: false, errors: plan.errors };

  const staged = reportToEvents(report);
  const rows = staged.map((e, i) => ({
    matchId: match.id,
    clientEventId: `${match.id}-e${i}`,
    schemaVersion: EVENT_SCHEMA_VERSION,
    type: e.type,
    actorId: userId,
    playerId: e.playerId,
    payload: e.payload,
  }));

  // Replace any earlier draft, then stage. (Nothing is applied yet.) The events
  // go in several statements because a busy game makes more of them than D1
  // will take bound parameters for in one INSERT — see lib/db/bulk.ts.
  await db.batch([
    db.delete(matchEvents).where(eq(matchEvents.matchId, match.id)),
    ...insertGroups(matchEvents, rows).map((g) =>
      db.insert(matchEvents).values(g),
    ),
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

interface CommitOptions {
  /** "reversed": undo the stored plan first (editing a committed result). */
  baseMode: "current" | "reversed";
  /** Write the report's events (override/edit); skip when confirming a stage. */
  writeReport: boolean;
  /** Delete prior events first (pre-commit override replacing a draft). */
  clearPrior: boolean;
  /** Audit event marking how this commit happened. */
  auditType: string;
  /** Use the full Dedicated-Fans winnings formula (winningsFormula flag). */
  winningsFormula?: boolean;
  /** Record player appearances (matches-played) at commit. */
  statEvents?: boolean;
}

/** Extra options callers pass to a commit (e.g. resolved feature flags). */
export interface CommitFlags {
  winningsFormula?: boolean;
  /** Record player appearances (matches-played) at commit. */
  statEvents?: boolean;
}

/**
 * The single commit engine: compute the plan against the base roster (optionally
 * reversing a prior applied plan), then apply rosters + treasuries + match state
 * in ONE transaction.
 */
async function commitCore(
  db: Db,
  match: Match,
  report: ReportInput,
  userId: string,
  opts: CommitOptions,
): Promise<FileResult> {
  const roster = await loadMatchPlayers(db, match);
  // Score is derived from touchdown attributions — authoritative for the match
  // row and standings, in confirm, override, and edit-committed paths alike.
  Object.assign(report, deriveScores(roster, report));
  // As in stageReport: the style comes from the teams, never from the caller.
  report.style = await matchStyle(db, match);
  const teamRows = await db
    .select({
      id: teams.id,
      treasury: teams.treasury,
      dedicatedFans: teams.dedicatedFans,
    })
    .from(teams)
    .where(inArray(teams.id, [match.homeTeamId, match.awayTeamId]));
  const dfById = new Map(teamRows.map((t) => [t.id, t.dedicatedFans]));

  // Base state = current, or current with the stored plan reversed out.
  const baseState = new Map(roster.map((p) => [p.id, toDevState(p)]));
  const baseTreasury = new Map(teamRows.map((t) => [t.id, t.treasury]));
  let priorPlan: CommitPlan | null = null;

  if (opts.baseMode === "reversed") {
    priorPlan = await readCommitPlan(db, match.id);
    if (!priorPlan) {
      return { ok: false, errors: ["No stored commit to reverse."] };
    }
    for (const u of priorPlan.playerUpdates) {
      const s = baseState.get(u.playerId);
      if (s) baseState.set(u.playerId, reverseUpdate(s, u));
    }
    for (const t of priorPlan.teamUpdates) {
      baseTreasury.set(t.teamId, (baseTreasury.get(t.teamId) ?? 0) - t.winningsGold);
    }
  }

  // Compute the amended plan against the base player states.
  const baseStates: PlayerState[] = roster.map((p) => {
    const s = baseState.get(p.id)!;
    return { id: p.id, teamId: p.teamId, spp: s.spp, advancements: s.advancements };
  });
  const useFormula = opts.winningsFormula ?? false;
  const plan = buildCommitPlan(baseStates, report, {
    winningsGold: (w) => winningsGold(w.d6, dfById.get(w.teamId) ?? 1, useFormula),
  });
  if (plan.errors.length) return { ok: false, errors: plan.errors };

  const newById = new Map(plan.playerUpdates.map((u) => [u.playerId, u]));
  // Every player touched by the prior plan (reset to reversed base) or the new
  // plan (base + new delta) must be written.
  const affected = new Set<string>([
    ...newById.keys(),
    ...(priorPlan?.playerUpdates.map((u) => u.playerId) ?? []),
  ]);

  const nonce = Date.now().toString(36);
  const statements: Stmt[] = [];

  if (opts.clearPrior) {
    statements.push(db.delete(matchEvents).where(eq(matchEvents.matchId, match.id)));
  }

  for (const pid of affected) {
    const base = baseState.get(pid);
    if (!base) continue;
    const u = newById.get(pid);
    const final = u ? applyUpdate(base, u) : base;
    statements.push(
      db
        .update(players)
        .set({
          spp: final.spp,
          advancements: final.advancements,
          missingGames: final.missingGames,
          niggling: final.niggling,
          characteristicReductions: final.characteristicReductions,
          dead: final.dead,
          departed: final.departed ?? false,
          updatedAt: new Date(),
        })
        .where(eq(players.id, pid)),
    );
  }

  const affectedTeams = new Set<string>([
    ...plan.teamUpdates.map((t) => t.teamId),
    ...(priorPlan?.teamUpdates.map((t) => t.teamId) ?? []),
  ]);
  for (const tid of affectedTeams) {
    const base = baseTreasury.get(tid) ?? 0;
    const add = plan.teamUpdates.find((t) => t.teamId === tid)?.winningsGold ?? 0;
    statements.push(
      db
        .update(teams)
        .set({ treasury: base + add, updatedAt: new Date() })
        .where(eq(teams.id, tid)),
    );
  }

  if (opts.writeReport) {
    const evts = reportToEvents(report).map((e, i) => ({
      matchId: match.id,
      clientEventId: `${match.id}-${nonce}-e${i}`,
      schemaVersion: EVENT_SCHEMA_VERSION,
      type: e.type,
      actorId: userId,
      playerId: e.playerId,
      payload: e.payload,
    }));
    for (const g of insertGroups(matchEvents, evts)) {
      statements.push(db.insert(matchEvents).values(g));
    }
  }

  // Record matches-played appearances (statEvents flag). Uses the pre-commit
  // roster so a player who played and then died this game still counts.
  if (opts.statEvents) {
    const appearances = roster
      .filter((p) => playedInGame(p))
      .map((p) => ({ matchId: match.id, playerId: p.id }));
    for (const g of insertGroups(playerAppearances, appearances)) {
      statements.push(db.insert(playerAppearances).values(g).onConflictDoNothing());
    }
  }

  // Store the applied plan (for future reversal) + an audit event.
  statements.push(
    db.insert(matchEvents).values({
      matchId: match.id,
      clientEventId: `${match.id}-plan-${nonce}`,
      schemaVersion: EVENT_SCHEMA_VERSION,
      type: MATCH_EVENT_TYPES.commitPlan,
      actorId: userId,
      playerId: null,
      payload: { plan },
    }),
    db.insert(matchEvents).values({
      matchId: match.id,
      clientEventId: `${match.id}-${opts.auditType}-${nonce}`,
      schemaVersion: EVENT_SCHEMA_VERSION,
      type: opts.auditType,
      actorId: userId,
      playerId: null,
      payload: {},
    }),
    db
      .update(matches)
      .set({
        state: "committed",
        homeScore: report.homeScore,
        awayScore: report.awayScore,
        filedById: match.filedById ?? userId,
        confirmedById: userId,
        updatedAt: new Date(),
      })
      .where(eq(matches.id, match.id)),
  );

  await db.batch(statements as [Stmt, ...Stmt[]]);
  return { ok: true, errors: [] };
}

/** Opponent/staff confirms a staged report → commit. */
export async function confirmStaged(
  db: Db,
  match: Match,
  userId: string,
  flags: CommitFlags = {},
): Promise<FileResult> {
  const events = await readStagedEvents(db, match.id);
  const report = reportFromEvents(events, {
    homeTeamId: match.homeTeamId,
    awayTeamId: match.awayTeamId,
    style: await matchStyle(db, match),
  });
  return commitCore(db, match, report, userId, {
    baseMode: "current",
    writeReport: false,
    clearPrior: false,
    auditType: MATCH_EVENT_TYPES.resultConfirmed,
    winningsFormula: flags.winningsFormula,
    statEvents: flags.statEvents,
  });
}

/** Commissioner/admin files AND commits directly (pre-commit override). */
export async function overrideCommit(
  db: Db,
  match: Match,
  report: ReportInput,
  userId: string,
  flags: CommitFlags = {},
): Promise<FileResult> {
  return commitCore(db, match, report, userId, {
    baseMode: "current",
    writeReport: true,
    clearPrior: true,
    auditType: MATCH_EVENT_TYPES.resultConfirmed,
    winningsFormula: flags.winningsFormula,
  });
}

/**
 * GRANDFATHER edit (cascade policy): the edited game is NOT the latest, so we
 * keep already-earned advancements and only apply the SPP DIFFERENCE (new − old)
 * as a forward correction, plus the winnings/score change. Over-budget players
 * are reported as warnings. Injuries from the original game are left as-is.
 */
export async function grandfatherEdit(
  db: Db,
  match: Match,
  report: ReportInput,
  userId: string,
  flags: CommitFlags = {},
): Promise<FileResult> {
  const prior = await readCommitPlan(db, match.id);
  if (!prior) return { ok: false, errors: ["No stored commit to grandfather."] };

  const roster = await loadMatchPlayers(db, match);
  Object.assign(report, deriveScores(roster, report));
  const teamRows = await db
    .select({ id: teams.id, treasury: teams.treasury, dedicatedFans: teams.dedicatedFans })
    .from(teams)
    .where(inArray(teams.id, [match.homeTeamId, match.awayTeamId]));
  const dfById = new Map(teamRows.map((t) => [t.id, t.dedicatedFans]));
  const useFormula = flags.winningsFormula ?? false;

  // New SPP/winnings for the amended game (a plan never contains advancements —
  // those are bought separately in roster management).
  const newNoAdv = buildCommitPlan(
    roster.map(toPlayerState),
    report,
    { winningsGold: (w) => winningsGold(w.d6, dfById.get(w.teamId) ?? 1, useFormula) },
  );
  if (newNoAdv.errors.length) return { ok: false, errors: newNoAdv.errors };

  const deltas = grandfatherSppDeltas(prior, newNoAdv);
  const priorWin = new Map(prior.teamUpdates.map((t) => [t.teamId, t.winningsGold]));
  const newWin = new Map(newNoAdv.teamUpdates.map((t) => [t.teamId, t.winningsGold]));

  const byId = new Map(roster.map((p) => [p.id, p]));
  const statements: Stmt[] = [];
  const synthPlayers = [];
  for (const [pid, d] of deltas) {
    const cur = byId.get(pid);
    if (!cur) continue;
    statements.push(
      db.update(players).set({ spp: cur.spp + d, updatedAt: new Date() }).where(eq(players.id, pid)),
    );
    synthPlayers.push({
      playerId: pid,
      sppGained: d,
      newAdvancements: [],
      missingGamesDelta: 0,
      nigglingDelta: 0,
      characteristicReductions: [],
      dead: false,
    });
  }

  const treasuryById = new Map(teamRows.map((t) => [t.id, t.treasury]));
  const synthTeams = [];
  for (const tid of new Set([...priorWin.keys(), ...newWin.keys()])) {
    const d = (newWin.get(tid) ?? 0) - (priorWin.get(tid) ?? 0);
    if (d === 0) continue;
    statements.push(
      db.update(teams).set({ treasury: (treasuryById.get(tid) ?? 0) + d, updatedAt: new Date() }).where(eq(teams.id, tid)),
    );
    synthTeams.push({ teamId: tid, winningsGold: d });
  }

  const warnings: string[] = [];
  for (const p of roster) {
    const newSpp = p.spp + (deltas.get(p.id) ?? 0);
    if (isOverBudget(newSpp, p.advancements)) {
      warnings.push(`${playerLabel(p)} is now over-budget on SPP.`);
    }
  }

  const nonce = Date.now().toString(36);
  const synthPlan: CommitPlan = { playerUpdates: synthPlayers, teamUpdates: synthTeams, errors: [] };
  const evts = reportToEvents(report).map((e, i) => ({
    matchId: match.id,
    clientEventId: `${match.id}-${nonce}-e${i}`,
    schemaVersion: EVENT_SCHEMA_VERSION,
    type: e.type,
    actorId: userId,
    playerId: e.playerId,
    payload: e.payload,
  }));
  statements.push(
    ...insertGroups(matchEvents, evts).map((g) =>
      db.insert(matchEvents).values(g),
    ),
    db.insert(matchEvents).values({
      matchId: match.id,
      clientEventId: `${match.id}-plan-${nonce}`,
      schemaVersion: EVENT_SCHEMA_VERSION,
      type: MATCH_EVENT_TYPES.commitPlan,
      actorId: userId,
      playerId: null,
      payload: { plan: synthPlan },
    }),
    db.insert(matchEvents).values({
      matchId: match.id,
      clientEventId: `${match.id}-grandfathered-${nonce}`,
      schemaVersion: EVENT_SCHEMA_VERSION,
      type: MATCH_EVENT_TYPES.reopened,
      actorId: userId,
      playerId: null,
      payload: { grandfathered: true, warnings },
    }),
    db
      .update(matches)
      .set({
        state: "committed",
        homeScore: report.homeScore,
        awayScore: report.awayScore,
        confirmedById: userId,
        updatedAt: new Date(),
      })
      .where(eq(matches.id, match.id)),
  );

  await db.batch(statements as [Stmt, ...Stmt[]]);
  return { ok: true, errors: [], warnings };
}

/** Commissioner/admin edits a COMMITTED result: reverse prior, apply amended. */
export async function editCommitted(
  db: Db,
  match: Match,
  report: ReportInput,
  userId: string,
  flags: CommitFlags = {},
): Promise<FileResult> {
  return commitCore(db, match, report, userId, {
    baseMode: "reversed",
    writeReport: true,
    clearPrior: false,
    auditType: MATCH_EVENT_TYPES.reopened,
    winningsFormula: flags.winningsFormula,
    statEvents: flags.statEvents,
  });
}
