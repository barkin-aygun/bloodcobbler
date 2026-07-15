import { useMemo, useState } from "react";
import { Form, Link, data, redirect } from "react-router";
import { eq, inArray } from "drizzle-orm";

import type { Route } from "./+types/match-report";
import {
  canEditMatch,
  canManageCompetition,
  type MatchRef,
} from "~/lib/authz/authz.ts";
import { requireAuthContext } from "~/lib/authz/guards.server.ts";
import { getDb } from "~/lib/db/index.ts";
import { matches, players, teams } from "~/lib/db/schema.ts";
import { resolveTeamDef } from "~/lib/roster-provider.server.ts";
import { availableSkills } from "~/lib/skills.ts";
import { isEnabled } from "~/lib/flags.ts";
import { flagOverrides } from "~/lib/flags.server.ts";
import {
  editCommitted,
  grandfatherEdit,
  isLatestCommittedGame,
  overrideCommit,
  readCommitPlan,
  readStagedEvents,
  stageReport,
} from "~/lib/postgame/commit.server.ts";
import { editStrategy, priorKilledPlayerIds } from "~/lib/postgame/cascade.ts";
import {
  buildCommitPlan,
  reportFromEvents,
  type AdvancementInput,
  type PlayerState,
  type ReportInput,
} from "~/lib/postgame/report.ts";
import {
  isSkillType,
  skillTierOf,
  sppCost,
  type AdvancementType,
  type Characteristic,
  type SppEventType,
} from "~/lib/rules/index.ts";
import { useFlag } from "~/lib/use-flags.ts";
import { STAT_EVENT_TYPES, type StatEventType } from "~/lib/stat-events.ts";

export function meta(_: Route.MetaArgs) {
  return [{ title: "Post-game report — Bloodcobbler" }];
}

const SPP_TYPES: { key: SppEventType; label: string }[] = [
  { key: "touchdown", label: "TD" },
  { key: "casualty", label: "Cas" },
  { key: "completion", label: "Comp" },
  { key: "interception", label: "Int" },
  { key: "deflection", label: "Defl" },
  { key: "throw_teammate", label: "T-mate" },
];

const ADV_TYPES: { key: AdvancementType; label: string }[] = [
  { key: "random_primary", label: "Random primary" },
  { key: "chosen_primary", label: "Chosen primary" },
  { key: "random_secondary", label: "Random secondary" },
  { key: "chosen_secondary", label: "Chosen secondary" },
  { key: "characteristic", label: "Characteristic" },
];

async function loadContext(env: Env, matchId: string, request: Request) {
  const db = getDb(env);
  const match = await db.query.matches.findFirst({
    where: eq(matches.id, matchId),
  });
  if (!match) throw data("Fixture not found.", { status: 404 });

  const teamRows = await db
    .select({
      id: teams.id,
      displayName: teams.displayName,
      ownerId: teams.ownerId,
      teamDefName: teams.teamDefName,
    })
    .from(teams)
    .where(inArray(teams.id, [match.homeTeamId, match.awayTeamId]));
  const playerRows = await db
    .select({
      id: players.id,
      teamId: players.teamId,
      name: players.name,
      positionName: players.positionName,
      spp: players.spp,
      advancements: players.advancements,
      dead: players.dead,
    })
    .from(players)
    .where(inArray(players.teamId, [match.homeTeamId, match.awayTeamId]));

  const { user, ctx } = await requireAuthContext(request, env);
  const home = teamRows.find((t) => t.id === match.homeTeamId);
  const away = teamRows.find((t) => t.id === match.awayTeamId);
  const ref: MatchRef = {
    competitionId: match.competitionId,
    state: match.state,
    homeOwnerId: home?.ownerId ?? "",
    awayOwnerId: away?.ownerId ?? "",
    filedById: match.filedById,
  };
  const isStaff = canManageCompetition(ctx, match.competitionId);

  return { db, match, home, away, playerRows, user, ctx, ref, isStaff };
}

/** file = coach stages; override = staff pre-commit; edit = staff re-edits committed. */
type WizardMode = "file" | "override" | "edit";

function wizardMode(state: string, isStaff: boolean): WizardMode {
  if (state === "committed") return "edit";
  return isStaff ? "override" : "file";
}

export async function loader({ params, request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const { db, match, home, away, playerRows, ctx, ref, isStaff } =
    await loadContext(env, params.id, request);

  // Staff may edit at any state; a coach only their own unsubmitted game
  // (canEditMatch already encodes both — committed ⇒ staff only).
  if (!canEditMatch(ctx, ref)) {
    throw redirect(`/matches/${match.id}`);
  }

  // Resolve each team's roster def (vendored OR custom CMS roster) so skill
  // access (primary/secondary categories) works for custom rosters too.
  const [homeDef, awayDef] = await Promise.all([
    resolveTeamDef(db, home?.teamDefName ?? ""),
    resolveTeamDef(db, away?.teamDefName ?? ""),
  ]);

  // Each player's advancement options come from their position's skill access
  // (primary/secondary categories) minus skills they already have.
  const shape = (teamId: string, rosterDef: Awaited<ReturnType<typeof resolveTeamDef>>) =>
    playerRows
      .filter((p) => p.teamId === teamId)
      .map((p) => {
        const def = rosterDef?.players.find(
          (pp) => pp.name === p.positionName || pp.position === p.positionName,
        );
        const owned = [
          ...(def?.skills ?? []),
          ...p.advancements.filter((a) => a.kind === "skill").map((a) => a.value),
        ];
        const access = {
          primary: def?.primary ?? [],
          secondary: def?.secondary ?? [],
          owned,
        };
        return {
          id: p.id,
          name: p.name ?? p.positionName,
          spp: p.spp,
          advancements: p.advancements,
          primarySkills: availableSkills(access, "primary"),
          secondarySkills: availableSkills(access, "secondary"),
        };
      });

  // Prefill the wizard with the currently-recorded report (empty for a fresh
  // fixture) so a commissioner amends rather than re-enters.
  const events = await readStagedEvents(db, match.id);
  const prefill = reportFromEvents(events, {
    homeTeamId: match.homeTeamId,
    awayTeamId: match.awayTeamId,
  });

  return {
    id: match.id,
    mode: wizardMode(match.state, isStaff),
    home: {
      id: match.homeTeamId,
      name: home?.displayName ?? "Home",
      players: shape(match.homeTeamId, homeDef),
    },
    away: {
      id: match.awayTeamId,
      name: away?.displayName ?? "Away",
      players: shape(match.awayTeamId, awayDef),
    },
    prefill,
  };
}

export async function action({ params, request, context }: Route.ActionArgs) {
  const env = context.cloudflare.env;
  const { db, match, ctx, ref, user, isStaff } = await loadContext(
    env,
    params.id,
    request,
  );

  if (!canEditMatch(ctx, ref)) {
    throw new Response("Forbidden", { status: 403 });
  }

  const form = await request.formData();
  let report: ReportInput;
  try {
    report = JSON.parse(String(form.get("report") ?? "")) as ReportInput;
  } catch {
    return { errors: ["Could not read the report."] };
  }
  // Trust only the fixture's own team ids, never the client's.
  report.homeTeamId = match.homeTeamId;
  report.awayTeamId = match.awayTeamId;

  // Committed → staff reverses & re-applies; pre-commit staff → override commit;
  // pre-commit coach → stage for the opponent to confirm.
  const overrides = await flagOverrides(db);
  const envRec = env as unknown as Record<string, unknown>;
  const commitFlags = {
    winningsFormula: isEnabled("winningsFormula", envRec, overrides),
    statEvents: isEnabled("statEvents", envRec, overrides),
  };
  let result;
  if (match.state === "committed") {
    // Cascade policy (editCascade flag): grandfather non-latest edits; extra
    // confirmation when the game killed a player.
    const cascadeOn = isEnabled("editCascade", envRec, overrides);
    if (cascadeOn) {
      const prior = await readCommitPlan(db, match.id);
      const killed = prior ? priorKilledPlayerIds(prior) : [];
      if (killed.length > 0 && String(form.get("confirmKilled") ?? "") !== "true") {
        return {
          errors: [
            `This game killed ${killed.length} player(s). Re-confirm to edit (check "I understand" and resubmit).`,
          ],
          needsKilledConfirm: true,
        };
      }
      const latest = await isLatestCommittedGame(db, match);
      result =
        editStrategy(latest, true) === "grandfather"
          ? await grandfatherEdit(db, match, report, user.id, commitFlags)
          : await editCommitted(db, match, report, user.id, commitFlags);
    } else {
      result = await editCommitted(db, match, report, user.id, commitFlags);
    }
  } else if (isStaff) {
    result = await overrideCommit(db, match, report, user.id, commitFlags);
  } else {
    result = await stageReport(db, match, report, user.id);
  }
  if (!result.ok) return { errors: result.errors };
  throw redirect(`/matches/${match.id}`);
}

type Team = Route.ComponentProps["loaderData"]["home"];

const MODE_COPY: Record<string, { title: string; blurb: string; submit: string }> = {
  file: {
    title: "Post-game report",
    blurb: "Enter raw events; the engine computes SPP and development. Nothing changes until your opponent confirms.",
    submit: "File report (stage for confirmation)",
  },
  override: {
    title: "File & commit (commissioner)",
    blurb: "As commissioner you can file and commit this result directly, without the opposing coach confirming.",
    submit: "File & commit",
  },
  edit: {
    title: "Edit committed result",
    blurb: "Amend an already-committed result. The previous result is reversed and this one applied — standings and rosters update.",
    submit: "Save corrected result",
  },
};

export default function MatchReport({ loaderData, actionData }: Route.ComponentProps) {
  const { id, mode, home, away, prefill } = loaderData;
  const copy = MODE_COPY[mode] ?? MODE_COPY.file!;
  const allPlayers = [...home.players, ...away.players];
  const homeIds = new Set(home.players.map((p) => p.id));

  // Initialise the form from the currently-recorded report (empty for a fresh
  // fixture; the filed/committed report when amending).
  const initialSpp: Record<string, Partial<Record<SppEventType, number>>> = {};
  for (const e of prefill.sppEvents) {
    const row = (initialSpp[e.playerId] ??= {});
    row[e.type] = (row[e.type] ?? 0) + 1;
  }
  let initMvpHome = "";
  let initMvpAway = "";
  for (const m of prefill.mvps) {
    if (homeIds.has(m.playerId)) initMvpHome = m.playerId;
    else initMvpAway = m.playerId;
  }
  let initWinHome = 0;
  let initWinAway = 0;
  for (const w of prefill.winnings) {
    if (w.teamId === home.id) initWinHome = w.d6;
    else if (w.teamId === away.id) initWinAway = w.d6;
  }

  // spp[playerId][sppType] = count
  const [spp, setSpp] = useState<Record<string, Partial<Record<SppEventType, number>>>>(initialSpp);
  const [mvpHome, setMvpHome] = useState(initMvpHome);
  const [mvpAway, setMvpAway] = useState(initMvpAway);
  const [casualties, setCasualties] = useState<{ playerId: string; d16: number; d6: number }[]>(
    prefill.casualties.map((c) => ({ playerId: c.playerId, d16: c.d16, d6: c.d6 ?? 1 })),
  );
  const [advs, setAdvs] = useState<{ playerId: string; type: AdvancementType; value: string }[]>(
    prefill.advancements.map((a) => ({ playerId: a.playerId, type: a.type, value: a.value })),
  );
  const [winHome, setWinHome] = useState(initWinHome);
  const [winAway, setWinAway] = useState(initWinAway);

  // Non-SPP stat events (catch/foul/ejection/crowd_push) — statEvents feature.
  const statOn = useFlag("statEvents");
  const initStat: Record<string, Partial<Record<StatEventType, number>>> = {};
  for (const s of prefill.statEvents ?? []) {
    const row = (initStat[s.playerId] ??= {});
    row[s.type] = (row[s.type] ?? 0) + 1;
  }
  const [statCounts, setStatCounts] = useState(initStat);
  const setStat = (pid: string, type: StatEventType, n: number) =>
    setStatCounts((s) => ({ ...s, [pid]: { ...s[pid], [type]: n } }));

  // Score is DERIVED from touchdowns attributed to each side — no separate
  // input, so the score can't disagree with the per-player attributions.
  const tdFor = (team: Team) =>
    team.players.reduce((n, p) => n + (spp[p.id]?.touchdown ?? 0), 0);
  const homeScore = tdFor(home);
  const awayScore = tdFor(away);

  const playerById = new Map(allPlayers.map((p) => [p.id, p]));

  // The report WITHOUT advancements — SPP gained per player does not depend on
  // advancements, so this drives the affordability of each advancement row.
  const baseReport: ReportInput = useMemo(() => {
    const sppEvents: ReportInput["sppEvents"] = [];
    for (const [pid, counts] of Object.entries(spp)) {
      for (const [type, n] of Object.entries(counts)) {
        for (let i = 0; i < (n ?? 0); i++) {
          sppEvents.push({ playerId: pid, type: type as SppEventType });
        }
      }
    }
    const mvps = [mvpHome, mvpAway]
      .filter(Boolean)
      .map((playerId) => ({ playerId }));
    const winnings: ReportInput["winnings"] = [];
    if (winHome > 0) winnings.push({ teamId: home.id, d6: winHome });
    if (winAway > 0) winnings.push({ teamId: away.id, d6: winAway });
    const statEvents: ReportInput["statEvents"] = [];
    for (const [pid, counts] of Object.entries(statCounts)) {
      for (const [type, n] of Object.entries(counts)) {
        for (let i = 0; i < (n ?? 0); i++) statEvents!.push({ playerId: pid, type: type as StatEventType });
      }
    }
    return {
      homeTeamId: home.id,
      awayTeamId: away.id,
      homeScore,
      awayScore,
      sppEvents,
      mvps,
      casualties: casualties.filter((c) => c.playerId && c.d16 >= 1 && c.d16 <= 16),
      advancements: [],
      winnings,
      statEvents,
    };
  }, [home.id, away.id, homeScore, awayScore, spp, mvpHome, mvpAway, casualties, winHome, winAway, statCounts]);

  const states: PlayerState[] = allPlayers.map((p) => ({
    id: p.id,
    teamId: "",
    spp: p.spp,
    advancements: p.advancements,
  }));
  const preview = useMemo(() => buildCommitPlan(states, baseReport), [states, baseReport]);
  const sppGainedBy = new Map(preview.playerUpdates.map((u) => [u.playerId, u.sppGained]));

  // Per-row advancement status: available SPP (banked + earned this game) vs the
  // cost at the player's next advancement number. Only complete + affordable rows
  // are actually bought — a bad row is flagged inline, never a silent drop or a
  // global submit block.
  type AdvStatus =
    | { kind: "empty" }
    | { kind: "need-value"; cost: number; available: number }
    | { kind: "short"; cost: number; available: number }
    | { kind: "ok"; cost: number; available: number };
  const perPlayer = new Map<string, { count: number; spent: number }>();
  const advStatus: AdvStatus[] = advs.map((a) => {
    const player = a.playerId ? playerById.get(a.playerId) : undefined;
    if (!player) return { kind: "empty" };
    const pp = perPlayer.get(a.playerId) ?? { count: 0, spent: 0 };
    const advNumber = player.advancements.length + pp.count + 1;
    const cost = sppCost(a.type, advNumber);
    const existingSpent = player.advancements.reduce((s, x) => s + x.sppCost, 0);
    const available = player.spp + (sppGainedBy.get(a.playerId) ?? 0) - existingSpent - pp.spent;
    if (!a.value) return { kind: "need-value", cost, available };
    if (cost > available) return { kind: "short", cost, available };
    perPlayer.set(a.playerId, { count: pp.count + 1, spent: pp.spent + cost });
    return { kind: "ok", cost, available };
  });
  const includedAdvs: AdvancementInput[] = advs
    .filter((_, i) => advStatus[i]!.kind === "ok")
    .map((a) => ({ playerId: a.playerId, type: a.type, value: a.value }));

  const report: ReportInput = { ...baseReport, advancements: includedAdvs };

  /** Skills/characteristics a given advancement row may pick. */
  const optionsFor = (a: { playerId: string; type: AdvancementType }): string[] => {
    const player = a.playerId ? playerById.get(a.playerId) : undefined;
    if (!player) return [];
    if (!isSkillType(a.type)) {
      return ["MA", "ST", "AG", "PA", "AV"] satisfies Characteristic[];
    }
    return skillTierOf(a.type) === "primary" ? player.primarySkills : player.secondarySkills;
  };

  const setSppCount = (pid: string, type: SppEventType, n: number) =>
    setSpp((s) => ({ ...s, [pid]: { ...s[pid], [type]: n } }));

  const rollMvp = (team: Team, set: (id: string) => void) => {
    if (team.players.length === 0) return;
    const i = Math.floor(Math.random() * team.players.length);
    set(team.players[i]!.id);
  };

  function TeamSpp({ team }: { team: Team }) {
    return (
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full min-w-[560px] text-sm">
          <thead className="bg-surface-2 text-left text-xs uppercase text-muted">
            <tr>
              <th className="px-2 py-2">{team.name}</th>
              {SPP_TYPES.map((t) => (
                <th key={t.key} className="px-2 py-2 text-center">{t.label}</th>
              ))}
              <th className="px-2 py-2 text-center">+SPP</th>
            </tr>
          </thead>
          <tbody>
            {team.players.map((p) => (
              <tr key={p.id} className="border-t border-line">
                <td className="px-2 py-1">
                  <span className="text-parchment">{p.name}</span>{" "}
                  <span className="text-xs text-muted">({p.spp} spp)</span>
                </td>
                {SPP_TYPES.map((t) => (
                  <td key={t.key} className="px-2 py-1 text-center">
                    <input
                      type="number"
                      min={0}
                      value={spp[p.id]?.[t.key] ?? 0}
                      onChange={(e) => setSppCount(p.id, t.key, Number(e.target.value))}
                      className="w-12 rounded border border-line bg-pitch px-1 py-0.5 text-center"
                    />
                  </td>
                ))}
                <td className="px-2 py-1 text-center font-semibold text-gold">
                  {sppGainedBy.get(p.id) ?? 0}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div>
        <Link to={`/matches/${id}`} className="text-sm text-muted hover:text-gold">
          ← Fixture
        </Link>
        <h1 className="mt-2 text-2xl font-bold text-blood-bright">{copy.title}</h1>
        <p className="text-sm text-muted">{copy.blurb}</p>
      </div>

      <Form method="post" className="space-y-8">
        <input type="hidden" name="report" value={JSON.stringify(report)} />

        {/* 1. Score — derived live from the touchdowns attributed below. */}
        <section>
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">Score</h2>
          <div className="flex items-center justify-center gap-4 rounded-lg border border-line bg-surface px-6 py-3">
            <span className="text-sm text-parchment">{home.name}</span>
            <span className="text-2xl font-bold text-gold tabular-nums">
              {homeScore} – {awayScore}
            </span>
            <span className="text-sm text-parchment">{away.name}</span>
          </div>
          <p className="mt-1 text-center text-xs text-muted">
            Record each touchdown by tagging it to the scoring player (TD column);
            the score follows automatically.
          </p>
        </section>

        {/* 2. SPP events */}
        <section className="space-y-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">SPP events</h2>
          <TeamSpp team={home} />
          <TeamSpp team={away} />
        </section>

        {/* 3. MVP */}
        <section>
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">MVP (flat 4 SPP, random)</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {([[home, mvpHome, setMvpHome], [away, mvpAway, setMvpAway]] as const).map(
              ([team, val, set], i) => (
                <div key={i} className="flex items-center gap-2 text-sm">
                  <select value={val} onChange={(e) => set(e.target.value)}
                    className="flex-1 rounded border border-line bg-surface px-2 py-1">
                    <option value="">{team.name}: pick MVP…</option>
                    {team.players.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                  <button type="button" onClick={() => rollMvp(team, set)}
                    className="rounded border border-line px-2 py-1 text-xs hover:border-gold hover:text-gold">
                    Roll
                  </button>
                </div>
              ),
            )}
          </div>
        </section>

        {/* 4. Injuries */}
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Casualties &amp; injuries</h2>
            <button type="button"
              onClick={() => setCasualties((c) => [...c, { playerId: "", d16: 1, d6: 1 }])}
              className="text-xs text-gold hover:underline">+ Add casualty</button>
          </div>
          {casualties.length === 0 && <p className="text-sm text-muted">None.</p>}
          {casualties.map((c, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2 text-sm">
              <select value={c.playerId}
                onChange={(e) => setCasualties((cs) => cs.map((x, j) => j === i ? { ...x, playerId: e.target.value } : x))}
                className="rounded border border-line bg-surface px-2 py-1">
                <option value="">Injured player…</option>
                {allPlayers.map((p) => (<option key={p.id} value={p.id}>{p.name}</option>))}
              </select>
              <label className="text-xs text-muted">D16
                <input type="number" min={1} max={16} value={c.d16}
                  onChange={(e) => setCasualties((cs) => cs.map((x, j) => j === i ? { ...x, d16: Number(e.target.value) } : x))}
                  className="ml-1 w-14 rounded border border-line bg-surface px-1 py-0.5" />
              </label>
              <label className="text-xs text-muted">D6 (lasting)
                <input type="number" min={1} max={6} value={c.d6}
                  onChange={(e) => setCasualties((cs) => cs.map((x, j) => j === i ? { ...x, d6: Number(e.target.value) } : x))}
                  className="ml-1 w-12 rounded border border-line bg-surface px-1 py-0.5" />
              </label>
              <button type="button" onClick={() => setCasualties((cs) => cs.filter((_, j) => j !== i))}
                className="text-xs text-muted hover:text-blood-bright">remove</button>
            </div>
          ))}
        </section>

        {/* 5. Advancements */}
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Advancements (spend SPP)</h2>
            <button type="button"
              onClick={() => setAdvs((a) => [...a, { playerId: "", type: "random_primary", value: "" }])}
              className="text-xs text-gold hover:underline">+ Buy advancement</button>
          </div>
          <p className="text-xs text-muted">
            A player must have enough SPP — allocate touchdowns / casualties / MVP
            above, or use banked SPP. Only affordable, completed rows are bought.
          </p>
          {advs.length === 0 && <p className="text-sm text-muted">None.</p>}
          {advs.map((a, i) => {
            const st = advStatus[i]!;
            const opts = optionsFor(a);
            const isChar = !isSkillType(a.type);
            const isRandom = a.type === "random_primary" || a.type === "random_secondary";
            const rowClass =
              st.kind === "short"
                ? "border-blood/50 bg-blood/10"
                : st.kind === "ok"
                  ? "border-emerald-700/40 bg-emerald-950/20"
                  : "border-line";
            return (
              <div key={i} className={`space-y-1 rounded border ${rowClass} p-2`}>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <select value={a.playerId}
                    onChange={(e) => setAdvs((as) => as.map((x, j) => j === i ? { ...x, playerId: e.target.value, value: "" } : x))}
                    className="rounded border border-line bg-surface px-2 py-1">
                    <option value="">Player…</option>
                    {allPlayers.map((p) => (<option key={p.id} value={p.id}>{p.name}</option>))}
                  </select>
                  <select value={a.type}
                    onChange={(e) => setAdvs((as) => as.map((x, j) => j === i ? { ...x, type: e.target.value as AdvancementType, value: "" } : x))}
                    className="rounded border border-line bg-surface px-2 py-1">
                    {ADV_TYPES.map((t) => (<option key={t.key} value={t.key}>{t.label}</option>))}
                  </select>
                  <select value={a.value} disabled={!a.playerId}
                    onChange={(e) => setAdvs((as) => as.map((x, j) => j === i ? { ...x, value: e.target.value } : x))}
                    className="min-w-[10rem] rounded border border-line bg-surface px-2 py-1 disabled:opacity-40">
                    <option value="">
                      {isChar ? "Characteristic…" : isRandom ? "Rolled skill…" : "Skill…"}
                    </option>
                    {opts.map((o) => (<option key={o} value={o}>{o}</option>))}
                  </select>
                  <button type="button" onClick={() => setAdvs((as) => as.filter((_, j) => j !== i))}
                    className="text-xs text-muted hover:text-blood-bright">remove</button>
                </div>
                {st.kind !== "empty" && (
                  <div className="text-xs">
                    {st.kind === "ok" && (
                      <span className="text-emerald-400">{st.cost} SPP ✓ (have {st.available})</span>
                    )}
                    {st.kind === "short" && (
                      <span className="text-blood-bright">Needs {st.cost} SPP, has {st.available} — allocate more SPP or pick a cheaper advancement.</span>
                    )}
                    {st.kind === "need-value" && (
                      <span className="text-muted">Cost {st.cost} SPP · {st.available} available — pick a {isChar ? "characteristic" : "skill"}.</span>
                    )}
                  </div>
                )}
                {st.kind === "empty" && a.playerId === "" && (
                  <div className="text-xs text-muted">Pick a player.</div>
                )}
              </div>
            );
          })}
        </section>

        {/* 6. Winnings */}
        <section>
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">Winnings (D6 × 10k → treasury)</h2>
          <div className="flex items-center gap-4 text-sm">
            <label>{home.name}
              <input type="number" min={0} max={6} value={winHome}
                onChange={(e) => setWinHome(Number(e.target.value))}
                className="ml-2 w-14 rounded border border-line bg-surface px-2 py-1" />
            </label>
            <label>{away.name}
              <input type="number" min={0} max={6} value={winAway}
                onChange={(e) => setWinAway(Number(e.target.value))}
                className="ml-2 w-14 rounded border border-line bg-surface px-2 py-1" />
            </label>
          </div>
        </section>

        {/* 7. Stat events (non-SPP) — statEvents feature */}
        {statOn && (
          <section className="space-y-2">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Stat events (recorded, not scored)</h2>
            {[home, away].map((team) => (
              <div key={team.id} className="overflow-x-auto rounded-lg border border-line">
                <table className="w-full min-w-[520px] text-sm">
                  <thead className="bg-surface-2 text-left text-xs uppercase text-muted">
                    <tr>
                      <th className="px-2 py-2">{team.name}</th>
                      {STAT_EVENT_TYPES.map((t) => (
                        <th key={t} className="px-2 py-2 text-center">{t.replace("_", " ")}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {team.players.map((p) => (
                      <tr key={p.id} className="border-t border-line">
                        <td className="px-2 py-1 text-parchment">{p.name}</td>
                        {STAT_EVENT_TYPES.map((t) => (
                          <td key={t} className="px-2 py-1 text-center">
                            <input type="number" min={0} value={statCounts[p.id]?.[t] ?? 0}
                              onChange={(e) => setStat(p.id, t, Number(e.target.value))}
                              className="w-12 rounded border border-line bg-pitch px-1 py-0.5 text-center" />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </section>
        )}

        {/* Live preview + errors */}
        {preview.errors.length > 0 && (
          <ul className="list-disc rounded border border-blood/50 bg-blood/10 p-4 pl-8 text-sm text-blood-bright">
            {preview.errors.map((e, i) => (<li key={i}>{e}</li>))}
          </ul>
        )}
        {actionData?.errors && actionData.errors.length > 0 && (
          <ul className="list-disc rounded border border-blood/50 bg-blood/10 p-4 pl-8 text-sm text-blood-bright">
            {actionData.errors.map((e, i) => (<li key={i}>{e}</li>))}
          </ul>
        )}

        {mode === "edit" && (
          <label className="flex items-center gap-2 text-xs text-muted">
            <input type="checkbox" name="confirmKilled" value="true" />
            I understand this edit may affect a player killed/injured in this game
            (required to re-edit a game that killed a player, when the cascade
            policy is enabled).
          </label>
        )}

        <button
          disabled={preview.errors.length > 0}
          className="rounded bg-blood px-4 py-2 font-medium text-parchment hover:bg-blood-bright disabled:opacity-50">
          {copy.submit}
        </button>
      </Form>
    </div>
  );
}
