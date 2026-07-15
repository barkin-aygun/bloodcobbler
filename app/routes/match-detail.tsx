import { Form, Link, data, redirect } from "react-router";
import { eq, inArray } from "drizzle-orm";

import type { Route } from "./+types/match-detail";
import {
  canConfirmMatch,
  canEditMatch,
  canManageCompetition,
  type MatchRef,
} from "~/lib/authz/authz.ts";
import {
  getOptionalAuthContext,
  requireAuthContext,
} from "~/lib/authz/guards.server.ts";
import { getDb } from "~/lib/db/index.ts";
import { competitions, matches, players, teams } from "~/lib/db/schema.ts";
import { isUnsubmitted } from "~/lib/match/state.ts";
import { confirmStaged, readStagedEvents } from "~/lib/postgame/commit.server.ts";
import { reportFromEvents } from "~/lib/postgame/report.ts";
import { useFlag } from "~/lib/use-flags.ts";
import { isEnabled } from "~/lib/flags.ts";
import { flagOverrides } from "~/lib/flags.server.ts";

export function meta(_: Route.MetaArgs) {
  return [{ title: "Fixture — Bloodcobbler" }];
}

async function loadMatch(db: ReturnType<typeof getDb>, id: string) {
  const match = await db.query.matches.findFirst({ where: eq(matches.id, id) });
  if (!match) throw data("Fixture not found.", { status: 404 });
  return match;
}

function matchRefOf(
  match: { competitionId: string; state: MatchRef["state"]; filedById: string | null },
  homeOwnerId: string,
  awayOwnerId: string,
): MatchRef {
  return {
    competitionId: match.competitionId,
    state: match.state,
    homeOwnerId,
    awayOwnerId,
    filedById: match.filedById,
  };
}

export async function loader({ params, request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  const match = await loadMatch(db, params.id);

  const [comp, teamRows, auth] = await Promise.all([
    db.query.competitions.findFirst({
      where: eq(competitions.id, match.competitionId),
    }),
    db
      .select({ id: teams.id, displayName: teams.displayName, ownerId: teams.ownerId })
      .from(teams)
      .where(inArray(teams.id, [match.homeTeamId, match.awayTeamId])),
    getOptionalAuthContext(request, env),
  ]);

  const home = teamRows.find((t) => t.id === match.homeTeamId);
  const away = teamRows.find((t) => t.id === match.awayTeamId);
  const ref = matchRefOf(match, home?.ownerId ?? "", away?.ownerId ?? "");

  const canReport = auth ? canEditMatch(auth.ctx, ref) : false;
  const canConfirm = auth ? canConfirmMatch(auth.ctx, ref) : false;
  // Commissioner/admin: can edit/override/re-open a result at any state.
  const canEditResult = auth
    ? canManageCompetition(auth.ctx, match.competitionId)
    : false;

  // When staged, summarize the filed report so the opponent can review it.
  let staged: null | {
    homeScore: number;
    awayScore: number;
    sppEventCount: number;
    mvpCount: number;
    casualtyCount: number;
    advancements: { player: string; value: string }[];
  } = null;
  if (match.state === "awaiting_confirm" || match.state === "disputed") {
    const events = await readStagedEvents(db, match.id);
    const report = reportFromEvents(events, {
      homeTeamId: match.homeTeamId,
      awayTeamId: match.awayTeamId,
    });
    const rosterIds = [
      ...new Set(report.advancements.map((a) => a.playerId)),
    ];
    const nameRows = rosterIds.length
      ? await db
          .select({ id: players.id, name: players.name, positionName: players.positionName })
          .from(players)
          .where(inArray(players.id, rosterIds))
      : [];
    const nameById = new Map(
      nameRows.map((p) => [p.id, p.name ?? p.positionName]),
    );
    staged = {
      homeScore: report.homeScore,
      awayScore: report.awayScore,
      sppEventCount: report.sppEvents.length,
      mvpCount: report.mvps.length,
      casualtyCount: report.casualties.length,
      advancements: report.advancements.map((a) => ({
        player: nameById.get(a.playerId) ?? a.playerId,
        value: a.value,
      })),
    };
  }

  return {
    id: match.id,
    competition: comp ? { id: comp.id, name: comp.name } : null,
    home: home?.displayName ?? match.homeTeamId,
    away: away?.displayName ?? match.awayTeamId,
    homeTeamId: match.homeTeamId,
    awayTeamId: match.awayTeamId,
    state: match.state,
    homeScore: match.homeScore,
    awayScore: match.awayScore,
    round: match.round,
    canReport: canReport && isUnsubmitted(match.state),
    canConfirm,
    canEditResult,
    committed: match.state === "committed",
    staged,
  };
}

export async function action({ params, request, context }: Route.ActionArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  const { user, ctx } = await requireAuthContext(request, env);
  const match = await loadMatch(db, params.id);

  const teamRows = await db
    .select({ id: teams.id, ownerId: teams.ownerId })
    .from(teams)
    .where(inArray(teams.id, [match.homeTeamId, match.awayTeamId]));
  const home = teamRows.find((t) => t.id === match.homeTeamId);
  const away = teamRows.find((t) => t.id === match.awayTeamId);
  const ref = matchRefOf(match, home?.ownerId ?? "", away?.ownerId ?? "");

  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");

  if (intent === "confirm") {
    // A coach cannot self-confirm; only the opponent, a commissioner, or admin.
    if (!canConfirmMatch(ctx, ref)) {
      throw new Response("Forbidden", { status: 403 });
    }
    if (match.state !== "awaiting_confirm") {
      return { error: "This fixture is not awaiting confirmation." };
    }
    const ov = await flagOverrides(db);
    const envRec = env as unknown as Record<string, unknown>;
    const result = await confirmStaged(db, match, user.id, {
      winningsFormula: isEnabled("winningsFormula", envRec, ov),
      statEvents: isEnabled("statEvents", envRec, ov),
    });
    if (!result.ok) return { error: result.errors.join(" ") };
    throw redirect(`/matches/${match.id}`);
  }

  if (intent === "dispute") {
    // A participant or the competition's staff may flag a filed result.
    const mayDispute =
      canConfirmMatch(ctx, ref) ||
      user.id === ref.homeOwnerId ||
      user.id === ref.awayOwnerId;
    if (!mayDispute) throw new Response("Forbidden", { status: 403 });
    await db
      .update(matches)
      .set({ state: "disputed", updatedAt: new Date() })
      .where(eq(matches.id, match.id));
    return { ok: "Result disputed — a commissioner can resolve it." };
  }

  return { error: "Unknown action." };
}

const STATE_STYLE: Record<string, string> = {
  committed: "text-emerald-400",
  awaiting_confirm: "text-gold",
  disputed: "text-blood-bright",
};

export default function MatchDetail({ loaderData, actionData }: Route.ComponentProps) {
  const m = loaderData;
  const inducementsOn = useFlag("inducements");
  const starPlayersOn = useFlag("starPlayers");
  const showScore =
    m.state === "committed" && m.homeScore !== null && m.awayScore !== null;
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        {m.competition && (
          <Link
            to={`/competitions/${m.competition.id}`}
            className="text-sm text-muted hover:text-gold"
          >
            ← {m.competition.name}
          </Link>
        )}
      </div>

      <div className="rounded-lg border border-line bg-surface p-6 text-center">
        <div className="flex items-center justify-center gap-4 text-xl font-semibold text-parchment">
          <span>{m.home}</span>
          <span className="text-muted">
            {showScore ? `${m.homeScore} – ${m.awayScore}` : "vs"}
          </span>
          <span>{m.away}</span>
        </div>
        <div
          className={`mt-2 text-sm ${STATE_STYLE[m.state] ?? "text-muted"}`}
        >
          {m.state.replace(/_/g, " ")}
        </div>
      </div>

      {actionData?.error && (
        <p className="rounded border border-blood/50 bg-blood/10 px-3 py-2 text-sm text-blood-bright">
          {actionData.error}
        </p>
      )}
      {actionData?.ok && (
        <p className="rounded border border-emerald-700/50 bg-emerald-950/30 px-3 py-2 text-sm text-emerald-400">
          {actionData.ok}
        </p>
      )}

      <div className="flex flex-wrap gap-3">
        {m.canReport && (
          <Link
            to={`/matches/${m.id}/report`}
            className="inline-block rounded bg-blood px-4 py-2 font-medium text-parchment hover:bg-blood-bright"
          >
            File post-game report
          </Link>
        )}
        {/* Commissioner/admin: edit/override any result (incl. committed). */}
        {m.canEditResult && !m.canReport && (
          <Link
            to={`/matches/${m.id}/report`}
            className="inline-block rounded border border-gold px-4 py-2 font-medium text-gold hover:bg-gold/10"
          >
            {m.committed ? "Edit committed result" : "Edit / override result"}
          </Link>
        )}
        {inducementsOn && !m.committed && (
          <Link
            to={`/matches/${m.id}/inducements`}
            className="inline-block rounded border border-line px-4 py-2 text-sm hover:border-gold hover:text-gold"
          >
            Inducements
          </Link>
        )}
        {starPlayersOn && !m.committed && (
          <Link
            to={`/matches/${m.id}/star-players`}
            className="inline-block rounded border border-line px-4 py-2 text-sm hover:border-gold hover:text-gold"
          >
            Star Players
          </Link>
        )}
      </div>

      {m.staged && (
        <section className="space-y-3 rounded-lg border border-line bg-surface p-5">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">
            Filed result (awaiting confirmation)
          </h2>
          <div className="text-sm text-parchment">
            Score {m.staged.homeScore} – {m.staged.awayScore} · {m.staged.sppEventCount}{" "}
            SPP events · {m.staged.mvpCount} MVP · {m.staged.casualtyCount} casualties
          </div>
          {m.staged.advancements.length > 0 && (
            <div className="text-sm text-muted">
              Advancements:{" "}
              {m.staged.advancements
                .map((a) => `${a.player} → ${a.value}`)
                .join(", ")}
            </div>
          )}
          {m.state === "awaiting_confirm" && (
            <div className="flex gap-3 pt-1">
              {m.canConfirm && (
                <Form method="post">
                  <input type="hidden" name="intent" value="confirm" />
                  <button className="rounded bg-blood px-4 py-2 text-sm font-medium text-parchment hover:bg-blood-bright">
                    Confirm &amp; commit
                  </button>
                </Form>
              )}
              <Form method="post">
                <input type="hidden" name="intent" value="dispute" />
                <button className="rounded border border-line px-4 py-2 text-sm hover:border-blood-bright hover:text-blood-bright">
                  Dispute
                </button>
              </Form>
            </div>
          )}
          {m.state === "awaiting_confirm" && !m.canConfirm && (
            <p className="text-xs text-muted">
              The opposing coach (or a commissioner) confirms this to commit it.
            </p>
          )}
        </section>
      )}
    </div>
  );
}
