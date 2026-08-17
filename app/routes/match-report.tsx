import { useMemo, useState } from "react";
import { Form, Link, data, redirect, useFetcher } from "react-router";
import { and, eq, inArray } from "drizzle-orm";

import type { Route } from "./+types/match-report";
import {
  canEditMatch,
  canManageCompetition,
  type MatchRef,
} from "~/lib/authz/authz.ts";
import { requireAuthContext } from "~/lib/authz/guards.server.ts";
import { getDb } from "~/lib/db/index.ts";
import { playerLabel } from "~/lib/players.ts";
import { matches, players, teams } from "~/lib/db/schema.ts";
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
  type PlayerState,
  type ReportInput,
} from "~/lib/postgame/report.ts";
import { rulesetFor, type SppEventType } from "~/lib/rules/index.ts";
import { cryptoD6, rollOffers, skillTable } from "~/lib/advancement-roll.ts";
import { getPositionDef } from "~/lib/rosters.ts";
import { sevensCeremonies } from "~/lib/db/schema/features.ts";
import {
  selectCeremonyPlayer,
  tierForRoute,
} from "~/lib/sevens-ceremony.ts";
import { SKILL_CATEGORY_BY_CODE } from "~/data/schema.ts";
import { useFlag } from "~/lib/use-flags.ts";
import { STAT_EVENT_TYPES, type StatEventType } from "~/lib/stat-events.ts";

export function meta(_: Route.MetaArgs) {
  return [{ title: "Post-game report — Bloodcobbler" }];
}

/**
 * What coaches actually record. These three account for almost every SPP a
 * player earns, and putting six columns in front of someone filling in a report
 * after a game costs more than the rare ones are worth.
 */
const SPP_TYPES: { key: SppEventType; label: string; title: string }[] = [
  { key: "touchdown", label: "Touchdown", title: "3 SPP to the scoring player" },
  { key: "completion", label: "Completion", title: "1 SPP for a completed pass" },
  { key: "casualty", label: "Casualty", title: "2 SPP to the player who inflicted it" },
];

/**
 * At Sevens the same events are recorded but award nothing, so their captions
 * must not quote an SPP value the player will never receive.
 */
const SEVENS_TITLES: Partial<Record<SppEventType, string>> = {
  touchdown: "Tag the scoring player — the score follows from these",
  completion: "A completed pass",
  casualty: "The player who inflicted it",
  interception: "Deflected an opposing pass and caught it",
  deflection: "Knocked an opposing pass down without catching it",
  throw_teammate: "Threw a team-mate downfield",
};

/**
 * The rest of the BB2025 SPP events. They are real and they score, but most
 * teams never see one, so they stay behind a disclosure — revealed on demand,
 * and opened automatically when the game being edited already has one, so a
 * commissioner correcting an old report can still see everything in it.
 */
const RARE_SPP_TYPES: { key: SppEventType; label: string; title: string }[] = [
  {
    key: "interception",
    label: "Interception",
    title: "2 SPP — deflected an opposing pass and caught it",
  },
  {
    key: "deflection",
    label: "Deflection",
    title: "1 SPP — knocked an opposing pass down without catching it",
  },
  {
    key: "throw_teammate",
    label: "Throw team-mate",
    title: "1 SPP each to the thrower and the player thrown",
  },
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
      style: teams.style,
    })
    .from(teams)
    .where(inArray(teams.id, [match.homeTeamId, match.awayTeamId]));
  const playerRows = await db
    .select({
      id: players.id,
      teamId: players.teamId,
      name: players.name,
      number: players.number,
      positionName: players.positionName,
      spp: players.spp,
      advancements: players.advancements,
      dead: players.dead,
      departed: players.departed,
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
  /** Roster definition name for a team id — needed to look up skill tables. */
  const teamDefOf = (teamId: string) =>
    teamRows.find((t) => t.id === teamId)?.teamDefName ?? "";

  return { db, match, home, away, playerRows, user, ctx, ref, isStaff, teamDefOf };
}

/** file = coach stages; override = staff pre-commit; edit = staff re-edits committed. */
type WizardMode = "file" | "override" | "edit";

function wizardMode(state: string, isStaff: boolean): WizardMode {
  if (state === "committed") return "edit";
  return isStaff ? "override" : "file";
}

export async function loader({ params, request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const { db, match, home, away, playerRows, ctx, ref, isStaff, teamDefOf } =
    await loadContext(env, params.id, request);

  // Staff may edit at any state; a coach only their own unsubmitted game
  // (canEditMatch already encodes both — committed ⇒ staff only).
  if (!canEditMatch(ctx, ref)) {
    throw redirect(`/matches/${match.id}`);
  }

  // The wizard records SPP events / MVP / injuries / winnings — never
  // advancements (players spend SPP later in roster management), so a player
  // only needs its id, name, SPP, and advancements (for the SPP preview).
  // Sevens needs more per player than eleven-a-side: the random-skill table its
  // position draws from, and how many skills it has already earned (which is
  // what "The Draft" rolls against).
  const shape = (teamId: string) =>
    playerRows
      .filter((p) => p.teamId === teamId)
      .filter((p) => !p.departed)
      .map((p) => {
        const pos = getPositionDef(teamDefOf(p.teamId), p.positionName);
        const owned = [
          ...(pos?.skills ?? []),
          ...p.advancements.filter((a) => a.kind === "skill").map((a) => a.value),
        ];
        return {
          id: p.id,
          name: playerLabel(p),
          spp: p.spp,
          advancements: p.advancements,
          dead: p.dead,
          /** Skills earned since being hired — the Draft rolls against these. */
          skillsGained: p.advancements.filter((a) => a.kind === "skill").length,
          skillTables: {
            primary: skillTable(pos?.primary ?? []).filter((sk) => !owned.includes(sk)),
            secondary: skillTable(pos?.secondary ?? []).filter((sk) => !owned.includes(sk)),
          },
        };
      });

  // Prefill the wizard with the currently-recorded report (empty for a fresh
  // fixture) so a commissioner amends rather than re-enters.
  const events = await readStagedEvents(db, match.id);
  const style = home?.style ?? "elevens";

  // The Sevens ceremony in progress, per team: who was picked, and what the
  // dice offered once they were rolled.
  const ceremonyRows = style === "sevens"
    ? await db
        .select()
        .from(sevensCeremonies)
        .where(eq(sevensCeremonies.matchId, match.id))
    : [];
  const ceremonies = ceremonyRows.map((c) => {
    const player = playerRows.find((p) => p.id === c.playerId);
    const teamDefName =
      c.teamId === match.homeTeamId ? home?.teamDefName : away?.teamDefName;
    const pos = teamDefName && player
      ? getPositionDef(teamDefName, player.positionName)
      : undefined;
    const codes = (c.tier === "primary" ? pos?.primary : pos?.secondary) ?? [];
    return {
      teamId: c.teamId,
      route: c.route,
      tier: c.tier,
      playerId: c.playerId,
      playerName: player ? playerLabel(player) : "Unknown player",
      candidateCount: c.candidateIds.length,
      category: c.category,
      categories: codes.map((code) => ({
        code,
        name: SKILL_CATEGORY_BY_CODE[code as keyof typeof SKILL_CATEGORY_BY_CODE] ?? code,
      })),
      offers: c.offers,
      rerolls: c.rerolls,
    };
  });
  const prefill = reportFromEvents(events, {
    homeTeamId: match.homeTeamId,
    awayTeamId: match.awayTeamId,
    style,
  });

  return {
    id: match.id,
    mode: wizardMode(match.state, isStaff),
    style,
    ruleset: rulesetFor(style),
    ceremonies,
    home: {
      id: match.homeTeamId,
      name: home?.displayName ?? "Home",
      players: shape(match.homeTeamId),
    },
    away: {
      id: match.awayTeamId,
      name: away?.displayName ?? "Away",
      players: shape(match.awayTeamId),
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
  const intent = String(form.get("intent") ?? "");

  // --- The Sevens ceremony, beat one: who advances ------------------------
  // Parked server-side so the pick survives a refresh. A ceremony you can
  // re-run until you like the answer is not a ceremony.
  if (intent === "sevens-select") {
    const teamId = String(form.get("teamId") ?? "");
    if (teamId !== match.homeTeamId && teamId !== match.awayTeamId) {
      return { errors: ["That team is not in this game."] };
    }
    const route = form.get("route") === "random_player" ? "random_player" : "chosen_player";
    const killed = new Set(
      String(form.get("killedIds") ?? "").split(",").filter(Boolean),
    );
    const roster = await db
      .select({
        id: players.id,
        dead: players.dead,
        departed: players.departed,
      })
      .from(players)
      .where(eq(players.teamId, teamId));

    const picked = selectCeremonyPlayer(
      roster.map((r) => ({ ...r, killedThisGame: killed.has(r.id) })),
      route,
      String(form.get("playerId") ?? "") || null,
    );
    if ("error" in picked) return { errors: [picked.error] };

    // Re-selecting replaces the whole ceremony, dice included: changing who
    // advances must not keep a skill rolled for somebody else.
    await db
      .delete(sevensCeremonies)
      .where(
        and(
          eq(sevensCeremonies.matchId, match.id),
          eq(sevensCeremonies.teamId, teamId),
        ),
      );
    await db.insert(sevensCeremonies).values({
      matchId: match.id,
      teamId,
      route,
      playerId: picked.selection.player.id,
      candidateIds: picked.selection.candidates.map((c) => c.id),
      tier: tierForRoute(route),
      rolledById: user.id,
    });
    return { ok: true };
  }

  // --- Beat two: roll the skill -------------------------------------------
  if (intent === "sevens-roll") {
    const teamId = String(form.get("teamId") ?? "");
    const ceremony = await db.query.sevensCeremonies.findFirst({
      where: and(
        eq(sevensCeremonies.matchId, match.id),
        eq(sevensCeremonies.teamId, teamId),
      ),
    });
    if (!ceremony) return { errors: ["Select the player first."] };
    if (ceremony.offers.length > 0) {
      return { errors: ["The dice are already down — take one of the two skills."] };
    }

    const player = await db.query.players.findFirst({
      where: eq(players.id, ceremony.playerId),
    });
    const team = await db.query.teams.findFirst({ where: eq(teams.id, teamId) });
    const pos = team ? getPositionDef(team.teamDefName, player?.positionName ?? "") : undefined;
    if (!player || !pos) return { errors: ["Could not read that player's position."] };

    const allowed: string[] = ceremony.tier === "primary" ? pos.primary : pos.secondary;
    const category = String(form.get("category") ?? "") || allowed[0] || "";
    if (!allowed.includes(category)) {
      return { errors: ["That is not a category this player may roll on."] };
    }

    const owned: string[] = [
      ...pos.skills,
      ...player.advancements.filter((a) => a.kind === "skill").map((a) => a.value),
    ];
    const outcome = rollOffers(skillTable([category]), owned, cryptoD6);
    if (outcome.offers.length === 0) {
      return { errors: ["There are no skills left in that category to roll."] };
    }
    await db
      .update(sevensCeremonies)
      .set({ category, offers: outcome.offers, rerolls: outcome.rerolls })
      .where(eq(sevensCeremonies.id, ceremony.id));
    return { ok: true };
  }

  let report: ReportInput;
  try {
    report = JSON.parse(String(form.get("report") ?? "")) as ReportInput;
  } catch {
    return { errors: ["Could not read the report."] };
  }
  // Trust only the fixture's own team ids, never the client's.
  report.homeTeamId = match.homeTeamId;
  report.awayTeamId = match.awayTeamId;

  // A Sevens advancement must be one the DICE offered, for the player the dice
  // (or the coach's declared pick) landed on. The pure report builder cannot
  // check this — it has no access to the parked ceremony — so it is enforced
  // here, where a hand-made payload would otherwise be able to name any skill.
  for (const adv of report.sevensAdvancements ?? []) {
    const ceremony = await db.query.sevensCeremonies.findFirst({
      where: and(
        eq(sevensCeremonies.matchId, match.id),
        eq(sevensCeremonies.teamId, adv.teamId),
      ),
    });
    if (!ceremony) {
      return { errors: ["Run the post-game ceremony before filing."] };
    }
    if (ceremony.playerId !== adv.playerId) {
      return { errors: ["That is not the player the ceremony selected."] };
    }
    if (!ceremony.offers.some((o) => o.skill === adv.skill)) {
      return { errors: ["Take one of the two skills the dice offered."] };
    }
    adv.tier = ceremony.tier;
  }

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
    blurb: "Enter raw events; the engine computes SPP. Players spend banked SPP later in team management. Nothing changes until your opponent confirms.",
    submit: "File report (stage for confirmation)",
  },
  // Sevens awards no SPP at all, so the eleven-a-side promise would be a lie.
  "file:sevens": {
    title: "Post-game report",
    blurb: "Enter raw events. Sevens players earn no SPP — instead one player per team gains a randomly-rolled skill below. Nothing changes until your opponent confirms.",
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

/**
 * A counter with a target you can actually hit.
 *
 * A native number input puts its spinners in a ~10px stack in the corner, which
 * is close to unusable on a phone — and this is a form filled in at a table,
 * often on a phone, one tap per touchdown. Minus and plus flank the number at
 * full row height instead, and the count stays keyboard- and screen-reader
 * addressable.
 */
function Stepper({
  value,
  onChange,
  label,
  max = 99,
}: {
  value: number;
  onChange: (n: number) => void;
  /** What is being counted, for the button labels ("One more touchdown"). */
  label: string;
  max?: number;
}) {
  const btn =
    "flex h-8 w-8 shrink-0 items-center justify-center text-base leading-none text-muted transition-colors hover:text-gold focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold disabled:opacity-30 disabled:hover:text-muted";
  return (
    <div className="inline-flex items-center rounded border border-line bg-pitch">
      <button
        type="button"
        aria-label={`One fewer ${label}`}
        disabled={value <= 0}
        onClick={() => onChange(Math.max(0, value - 1))}
        className={btn}
      >
        −
      </button>
      <span
        aria-live="polite"
        className={`w-7 text-center tabular-nums ${value > 0 ? "text-parchment" : "text-muted"}`}
      >
        {value}
      </span>
      <button
        type="button"
        aria-label={`One more ${label}`}
        disabled={value >= max}
        onClick={() => onChange(Math.min(max, value + 1))}
        className={btn}
      >
        +
      </button>
    </div>
  );
}

export default function MatchReport({ loaderData, actionData }: Route.ComponentProps) {
  const { id, mode, home, away, prefill, style, ruleset, ceremonies } = loaderData;
  // The ceremony's two beats are server actions, so they post on their own
  // rather than through the wizard's single payload.
  const ceremonyFetcher = useFetcher();
  const isSevens = style === "sevens";
  const copy =
    (isSevens ? MODE_COPY[`${mode}:sevens`] : undefined) ??
    MODE_COPY[mode] ??
    MODE_COPY.file!;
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
  // Reveal the rare events when this report already contains one, so editing an
  // old game never silently hides part of what it recorded.
  const [showRare, setShowRare] = useState(
    prefill.sppEvents.some((e) => RARE_SPP_TYPES.some((r) => r.key === e.type)),
  );
  const [mvpHome, setMvpHome] = useState(initMvpHome);
  const [mvpAway, setMvpAway] = useState(initMvpAway);
  const [casualties, setCasualties] = useState<{ playerId: string; d16: number; d6: number }[]>(
    prefill.casualties.map((c) => ({ playerId: c.playerId, d16: c.d16, d6: c.d6 ?? 1 })),
  );
  const [winHome, setWinHome] = useState(initWinHome);
  const [winAway, setWinAway] = useState(initWinAway);

  // Sevens progression: one free random skill per team, plus a D6 per skilled
  // player for "The Draft". Keyed by team / player id so re-editing a filed
  // report shows what was recorded.
  const initAdv: Record<string, { playerId: string; tier: "primary" | "secondary"; skill: string }> = {};
  for (const a of prefill.sevensAdvancements ?? []) {
    initAdv[a.teamId] = { playerId: a.playerId, tier: a.tier, skill: a.skill };
  }
  const initDraft: Record<string, number> = {};
  for (const d of prefill.sevensDraftRolls ?? []) initDraft[d.playerId] = d.d6;
  const [sevensAdv, setSevensAdv] = useState(initAdv);
  const [draftRolls, setDraftRolls] = useState(initDraft);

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

  // The full report the wizard submits: SPP events, MVP, injuries, winnings, and
  // the derived score. A game never buys advancements — players spend banked SPP
  // later in roster management.
  const report: ReportInput = useMemo(() => {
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
    const sevensAdvancements: ReportInput["sevensAdvancements"] = [];
    const sevensDraftRolls: ReportInput["sevensDraftRolls"] = [];
    if (isSevens) {
      for (const [teamId, a] of Object.entries(sevensAdv)) {
        if (a.playerId && a.skill) {
          sevensAdvancements.push({ teamId, playerId: a.playerId, skill: a.skill, tier: a.tier });
        }
      }
      for (const p of allPlayers) {
        const d6 = draftRolls[p.id];
        // Only skilled players are exposed to the Draft at all.
        if (p.skillsGained > 0 && d6) {
          sevensDraftRolls.push({ playerId: p.id, d6, skillsGained: p.skillsGained });
        }
      }
    }
    return {
      homeTeamId: home.id,
      awayTeamId: away.id,
      homeScore,
      awayScore,
      sppEvents,
      // Sevens has no SPP, so it has no MVP to award it to.
      mvps: isSevens ? [] : mvps,
      casualties: casualties.filter((c) => c.playerId && c.d16 >= 1 && c.d16 <= 16),
      winnings,
      statEvents,
      style,
      sevensAdvancements,
      sevensDraftRolls,
    };
  }, [home.id, away.id, homeScore, awayScore, spp, mvpHome, mvpAway, casualties, winHome, winAway, statCounts, isSevens, style, sevensAdv, draftRolls, allPlayers]);

  const states: PlayerState[] = allPlayers.map((p) => ({
    id: p.id,
    // Real team id: the Sevens advancement check verifies the player it names
    // is actually on the team claiming it.
    teamId: homeIds.has(p.id) ? home.id : away.id,
    spp: p.spp,
    advancements: p.advancements,
  }));
  const preview = useMemo(() => buildCommitPlan(states, report), [states, report]);
  const sppGainedBy = new Map(preview.playerUpdates.map((u) => [u.playerId, u.sppGained]));

  const setSppCount = (pid: string, type: SppEventType, n: number) =>
    setSpp((s) => ({ ...s, [pid]: { ...s[pid], [type]: n } }));

  const rollMvp = (team: Team, set: (id: string) => void) => {
    if (team.players.length === 0) return;
    const i = Math.floor(Math.random() * team.players.length);
    set(team.players[i]!.id);
  };

  /**
   * The one advancement a Sevens team takes from this game, as a ceremony.
   *
   * Two beats, both dice: who advances, then which skill. Each is rolled on the
   * server and kept, so refreshing cannot deal a better hand — the same promise
   * the eleven-a-side roll makes.
   */
  function SevensAdvancement({ team }: { team: Team }) {
    const ceremony = ceremonies.find((c) => c.teamId === team.id);
    const cur = sevensAdv[team.id];
    const killedHere = casualties.filter((c) => c.d16 === 16).map((c) => c.playerId);
    const eligible = team.players.filter(
      (p) => !p.dead && !killedHere.includes(p.id),
    );
    const [route, setRoute] = useState<"chosen_player" | "random_player">(
      ceremony?.route ?? "chosen_player",
    );
    const [chosenId, setChosenId] = useState("");
    const busy = ceremonyFetcher.state !== "idle";

    const submit = (fields: Record<string, string>) =>
      ceremonyFetcher.submit({ ...fields, teamId: team.id }, { method: "post" });

    return (
      <div className="space-y-3 rounded border border-line p-3 text-sm">
        <div className="font-medium text-parchment">{team.name}</div>

        {/* Beat one — who advances. */}
        {!ceremony ? (
          <div className="space-y-2">
            <div className="font-display text-[0.7rem] uppercase tracking-widest text-muted">
              1 · Who advances
            </div>
            <label className="flex items-start gap-2">
              <input
                type="radio"
                name={`route-${team.id}`}
                checked={route === "chosen_player"}
                onChange={() => setRoute("chosen_player")}
                className="mt-1"
              />
              <span>
                A player of your choice
                <span className="block text-xs text-muted">
                  They roll a random <strong>primary</strong> skill.
                </span>
              </span>
            </label>
            <label className="flex items-start gap-2">
              <input
                type="radio"
                name={`route-${team.id}`}
                checked={route === "random_player"}
                onChange={() => setRoute("random_player")}
                className="mt-1"
              />
              <span>
                A randomly selected player
                <span className="block text-xs text-muted">
                  They roll a random <strong>secondary</strong> skill.
                </span>
              </span>
            </label>

            {route === "chosen_player" && (
              <select
                value={chosenId}
                onChange={(e) => setChosenId(e.target.value)}
                className="w-full rounded border border-line bg-surface px-2 py-1"
              >
                <option value="">Pick the player…</option>
                {eligible.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.skillsGained} earned)
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              disabled={busy || (route === "chosen_player" && !chosenId) || eligible.length === 0}
              onClick={() =>
                submit({
                  intent: "sevens-select",
                  route,
                  playerId: chosenId,
                  killedIds: killedHere.join(","),
                })
              }
              className="rounded border border-gold/60 px-3 py-1 text-gold hover:bg-gold/10 disabled:opacity-40"
            >
              {route === "random_player" ? "Draw a player" : "Confirm player"}
            </button>
            {eligible.length === 0 && (
              <p className="text-xs text-muted">
                Nobody on this team can advance from this game.
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-1">
            <div className="font-display text-[0.7rem] uppercase tracking-widest text-muted">
              1 · Who advances
            </div>
            <p>
              <span className="text-gold">{ceremony.playerName}</span>
              <span className="block text-xs text-muted">
                {ceremony.route === "random_player"
                  ? `Drawn at random from ${ceremony.candidateCount} eligible players.`
                  : "Chosen by the coach."}{" "}
                Rolling a {ceremony.tier} skill.
              </span>
            </p>
            {ceremony.offers.length === 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => submit({ intent: "sevens-select", route, playerId: chosenId, killedIds: killedHere.join(",") })}
                className="text-xs text-muted underline hover:text-gold"
              >
                Start over
              </button>
            )}
          </div>
        )}

        {/* Beat two — which skill. */}
        {ceremony && (
          <div className="space-y-2 border-t border-line pt-3">
            <div className="font-display text-[0.7rem] uppercase tracking-widest text-muted">
              2 · Which skill
            </div>

            {ceremony.offers.length === 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                {ceremony.categories.length > 1 && (
                  <select
                    id={`cat-${team.id}`}
                    defaultValue={ceremony.categories[0]?.code}
                    className="rounded border border-line bg-surface px-2 py-1"
                  >
                    {ceremony.categories.map((c) => (
                      <option key={c.code} value={c.code}>{c.name}</option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    const el = document.getElementById(`cat-${team.id}`) as HTMLSelectElement | null;
                    submit({
                      intent: "sevens-roll",
                      category: el?.value ?? ceremony.categories[0]?.code ?? "",
                    });
                  }}
                  className="rounded border border-gold/60 px-3 py-1 text-gold hover:bg-gold/10 disabled:opacity-40"
                >
                  Roll the dice
                </button>
                <span className="text-xs text-muted">
                  Two skills, take one — the roll stands.
                </span>
              </div>
            ) : (
              <div className="space-y-2">
                {ceremony.offers.map((o) => (
                  <label key={o.skill} className="flex items-center gap-2">
                    <input
                      type="radio"
                      name={`skill-${team.id}`}
                      checked={cur?.skill === o.skill}
                      onChange={() =>
                        setSevensAdv((s) => ({
                          ...s,
                          [team.id]: {
                            playerId: ceremony.playerId,
                            tier: ceremony.tier,
                            skill: o.skill,
                          },
                        }))
                      }
                    />
                    <span className="text-parchment">{o.skill}</span>
                    <span className="text-xs text-muted">
                      rolled {o.d1}, {o.d2}
                    </span>
                  </label>
                ))}
                {ceremony.rerolls.length > 0 && (
                  <p className="text-xs text-muted">
                    Re-rolled:{" "}
                    {ceremony.rerolls
                      .map((r) => `${r.skill} (${r.reason === "owned" ? "already had it" : "duplicate"})`)
                      .join(", ")}
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  /**
   * "The Draft": a D6 per player who has already earned skills. They are poached
   * if the roll is at or under how many they have — so this runs against the
   * skills they brought INTO the game, before the advancement above.
   */
  function SevensDraft() {
    const exposed = allPlayers.filter((p) => p.skillsGained > 0 && !p.dead);
    if (exposed.length === 0) {
      return (
        <p className="text-xs text-muted">
          The Draft: no player has earned a skill yet, so nobody is exposed.
        </p>
      );
    }
    return (
      <div className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
          The Draft — D6 per skilled player
        </h3>
        <div className="grid gap-2 sm:grid-cols-2">
          {exposed.map((p) => {
            const d6 = draftRolls[p.id] ?? 0;
            const poached = d6 >= 1 && d6 <= Math.min(p.skillsGained, 6);
            return (
              <label key={p.id} className="flex items-center gap-2 text-sm">
                <span className="flex-1 truncate">
                  {p.name}{" "}
                  <span className="text-xs text-muted">
                    (leaves on 1–{Math.min(p.skillsGained, 6)})
                  </span>
                </span>
                <input
                  type="number"
                  min={0}
                  max={6}
                  value={d6}
                  onChange={(e) =>
                    setDraftRolls((s) => ({ ...s, [p.id]: Number(e.target.value) }))
                  }
                  className="w-16 rounded border border-line bg-surface px-2 py-1"
                />
                <span
                  className={`w-16 shrink-0 text-xs ${poached ? "text-blood-bright" : "text-muted"}`}
                >
                  {d6 === 0 ? "unrolled" : poached ? "poached" : "stays"}
                </span>
              </label>
            );
          })}
        </div>
      </div>
    );
  }

  function TeamSpp({ team }: { team: Team }) {
    const columns = [...SPP_TYPES, ...(showRare ? RARE_SPP_TYPES : [])];
    return (
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full min-w-[38rem] text-sm">
          <thead className="bg-surface-2 text-left text-xs uppercase text-muted">
            <tr>
              <th className="px-2 py-2">{team.name}</th>
              {columns.map((t) => (
                <th
                  key={t.key}
                  title={isSevens ? SEVENS_TITLES[t.key] : t.title}
                  className="px-2 py-2 text-center"
                >
                  {t.label}
                </th>
              ))}
              {/* Sevens players bank no SPP, so a column of zeroes would be a
                  lie about what the game did. */}
              {!isSevens && <th className="px-2 py-2 text-center">SPP earned</th>}
            </tr>
          </thead>
          <tbody>
            {team.players.map((p) => (
              <tr key={p.id} className="border-t border-line">
                <td className="px-2 py-1">
                  <span className="text-parchment">{p.name}</span>
                  {!isSevens && (
                    <span className="text-xs text-muted"> ({p.spp} spp)</span>
                  )}
                </td>
                {columns.map((t) => (
                  <td key={t.key} className="px-2 py-1 text-center">
                    <Stepper
                      value={spp[p.id]?.[t.key] ?? 0}
                      onChange={(n) => setSppCount(p.id, t.key, n)}
                      label={`${t.label} for ${p.name}`}
                    />
                  </td>
                ))}
                {!isSevens && (
                  <td className="px-2 py-1 text-center font-semibold text-gold">
                    {sppGainedBy.get(p.id) ?? 0}
                  </td>
                )}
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
            Record each touchdown by tagging it to the scoring player (Touchdown
            column); the score follows automatically.
          </p>
        </section>

        {/* 2. SPP events */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">
              {isSevens ? "Match events" : "SPP events"}
            </h2>
            <button
              type="button"
              onClick={() => setShowRare((v) => !v)}
              className="text-xs text-muted underline underline-offset-2 hover:text-gold"
            >
              {showRare
                ? "Hide interceptions, deflections and throw team-mate"
                : "Also record interceptions, deflections, throw team-mate"}
            </button>
          </div>
          <TeamSpp team={home} />
          <TeamSpp team={away} />
        </section>

        {/* 3. MVP — eleven-a-side only: Sevens awards no SPP for it to carry. */}
        <section hidden={isSevens} aria-hidden={isSevens}>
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
              <label className="text-xs text-muted">Casualty roll (D16)
                <input type="number" min={1} max={16} value={c.d16}
                  onChange={(e) => setCasualties((cs) => cs.map((x, j) => j === i ? { ...x, d16: Number(e.target.value) } : x))}
                  className="ml-1 w-14 rounded border border-line bg-surface px-1 py-0.5" />
              </label>
              <label className="text-xs text-muted">Lasting injury (D6)
                <input type="number" min={1} max={6} value={c.d6}
                  onChange={(e) => setCasualties((cs) => cs.map((x, j) => j === i ? { ...x, d6: Number(e.target.value) } : x))}
                  className="ml-1 w-12 rounded border border-line bg-surface px-1 py-0.5" />
              </label>
              <button type="button" onClick={() => setCasualties((cs) => cs.filter((_, j) => j !== i))}
                className="text-xs text-muted hover:text-blood-bright">remove</button>
            </div>
          ))}
        </section>

        {/* Players earn SPP here; they SPEND it later in team management
            ("Develop players"), so the wizard has no advancement step. */}

        {isSevens && (
          <section className="space-y-4 rounded-lg border border-gold/40 bg-surface-2/50 p-4">
            <div>
              <h2 className="text-sm font-semibold uppercase tracking-wide text-gold">
                Sevens post-game
              </h2>
              <p className="mt-1 text-xs text-muted">
                {ruleset.label} players earn no SPP. Instead one player per team
                gains a randomly-rolled skill, and any player who has already
                earned skills risks being signed by a professional team.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              {([home, away] as const).map((team) => (
                <SevensAdvancement key={team.id} team={team} />
              ))}
            </div>

            <SevensDraft />
          </section>
        )}

        {/* 5. Winnings */}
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

        {/* 6. Stat events (non-SPP) — statEvents feature */}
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
                            <Stepper
                              value={statCounts[p.id]?.[t] ?? 0}
                              onChange={(n) => setStat(p.id, t, n)}
                              label={`${t.replace("_", " ")} for ${p.name}`}
                            />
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
