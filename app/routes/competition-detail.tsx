import { Form, Link, data } from "react-router";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";

import type { Route } from "./+types/competition-detail";
import { canManageAnnouncement, canManageCompetition } from "~/lib/authz/authz.ts";
import { Markdown } from "~/components/markdown.tsx";
import {
  getOptionalAuthContext,
  requireAuthContext,
} from "~/lib/authz/guards.server.ts";
import { getDb } from "~/lib/db/index.ts";
import { competitions, matches, players, teams, users } from "~/lib/db/schema.ts";
import { announcements, seasons } from "~/lib/db/schema/features.ts";
import { canEnterCompetition, computeCtv } from "~/lib/teams.ts";
import {
  DEFAULT_STANDINGS_CONFIG,
  annotateContention,
  computeStandings,
  totalPlayed,
  type StandingsConfig,
} from "~/lib/standings.ts";
import { roundRobin } from "~/lib/schedule.ts";
import { useFlag } from "~/lib/use-flags.ts";
import { isEnabled } from "~/lib/flags.ts";
import { flagOverrides } from "~/lib/flags.server.ts";

/** Read (or default) the standings config from a competition's settings JSON. */
function readStandingsSettings(settings: Record<string, unknown>): {
  config: StandingsConfig;
  playoffSpots: number;
} {
  const s = (settings?.standings ?? {}) as Partial<StandingsConfig> & {
    playoffSpots?: number;
  };
  return {
    config: {
      win: typeof s.win === "number" ? s.win : DEFAULT_STANDINGS_CONFIG.win,
      draw: typeof s.draw === "number" ? s.draw : DEFAULT_STANDINGS_CONFIG.draw,
      loss: typeof s.loss === "number" ? s.loss : DEFAULT_STANDINGS_CONFIG.loss,
      tiebreakers: Array.isArray(s.tiebreakers)
        ? s.tiebreakers
        : DEFAULT_STANDINGS_CONFIG.tiebreakers,
    },
    playoffSpots: typeof s.playoffSpots === "number" ? s.playoffSpots : 0,
  };
}

export function meta({ data }: Route.MetaArgs) {
  return [
    { title: data ? `${data.name} — Bloodcobbler` : "Competition — Bloodcobbler" },
  ];
}

const TYPE_LABEL: Record<string, string> = {
  league: "League",
  tournament: "Tournament",
  exhibition: "Exhibition",
};

function gp(n: number): string {
  return `${n.toLocaleString()} gp`;
}

export async function loader({ params, request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);

  const comp = await db.query.competitions.findFirst({
    where: eq(competitions.id, params.id),
  });
  if (!comp) throw data("Competition not found.", { status: 404 });

  const auth = await getOptionalAuthContext(request, env);
  const canManage = auth ? canManageCompetition(auth.ctx, comp.id) : false;

  const teamRows = await db
    .select()
    .from(teams)
    .where(eq(teams.competitionId, comp.id));
  const teamIds = teamRows.map((t) => t.id);
  const ownerIds = [...new Set(teamRows.map((t) => t.ownerId))];

  const [playerRows, matchRows, ownerRows, freeTeams] = await Promise.all([
    teamIds.length
      ? db
          .select({
            teamId: players.teamId,
            baseCost: players.baseCost,
            advancements: players.advancements,
          })
          .from(players)
          .where(inArray(players.teamId, teamIds))
      : Promise.resolve([]),
    db
      .select({
        id: matches.id,
        homeTeamId: matches.homeTeamId,
        awayTeamId: matches.awayTeamId,
        homeScore: matches.homeScore,
        awayScore: matches.awayScore,
        state: matches.state,
        round: matches.round,
        seasonId: matches.seasonId,
      })
      .from(matches)
      .where(eq(matches.competitionId, comp.id)),
    ownerIds.length
      ? db
          .select({ id: users.id, handle: users.handle })
          .from(users)
          .where(inArray(users.id, ownerIds))
      : Promise.resolve([]),
    // Free-agent teams a commissioner can add (filtered to eligible mode below).
    canManage
      ? db
          .select({ id: teams.id, displayName: teams.displayName, mode: teams.mode })
          .from(teams)
          .where(isNull(teams.competitionId))
      : Promise.resolve([]),
  ]);
  // Only offer free-agent teams whose mode may enter this competition type.
  const eligibleFreeTeams = freeTeams.filter((t) => canEnterCompetition(t.mode, comp.type));

  // Seasons scoping (flag): filter fixtures/standings to the selected (or current)
  // season. Off ⇒ everything is one implicit season (matchRows unfiltered).
  const seasonsOn = isEnabled("seasons", env as unknown as Record<string, unknown>, await flagOverrides(db));
  let seasonList: { id: string; name: string; isCurrent: boolean }[] = [];
  let selectedSeasonId: string | null = null;
  let matchRowsScoped = matchRows;
  if (seasonsOn) {
    const rows = await db.select().from(seasons).where(eq(seasons.competitionId, comp.id));
    seasonList = rows.sort((a, b) => a.sortOrder - b.sortOrder).map((s) => ({ id: s.id, name: s.name, isCurrent: s.isCurrent }));
    const url = new URL(request.url);
    const param = url.searchParams.get("season");
    selectedSeasonId = param || rows.find((s) => s.isCurrent)?.id || null;
    if (selectedSeasonId) matchRowsScoped = matchRows.filter((m) => m.seasonId === selectedSeasonId);
  }

  const handleById = new Map(ownerRows.map((u) => [u.id, u.handle]));
  const nameById = new Map(teamRows.map((t) => [t.id, t.displayName]));
  const ctvByTeam = new Map(
    teamRows.map((t) => [
      t.id,
      computeCtv(
        {
          teamDefName: t.teamDefName,
          rerolls: t.rerolls,
          assistantCoaches: t.assistantCoaches,
          cheerleaders: t.cheerleaders,
          apothecary: t.apothecary,
        },
        playerRows
          .filter((p) => p.teamId === t.id)
          .map((p) => ({ baseCost: p.baseCost, advancements: p.advancements })),
      ),
    ]),
  );

  // Standings enhancements (flag): configurable points/tiebreakers + playoff
  // contention/elimination highlighting. Config lives in competitions.settings.
  const standingsEnhanced = isEnabled(
    "standingsEnhancements",
    env as unknown as Record<string, unknown>,
    await flagOverrides(db),
  );
  const cfg = readStandingsSettings(comp.settings);
  const standings = computeStandings(
    teamIds,
    matchRowsScoped,
    standingsEnhanced ? cfg.config : DEFAULT_STANDINGS_CONFIG,
  );
  const hasGames = totalPlayed(standings) > 0;

  // Remaining (non-committed) games per team, for elimination math.
  const remainingByTeam: Record<string, number> = {};
  for (const m of matchRowsScoped) {
    if (m.state === "committed") continue;
    remainingByTeam[m.homeTeamId] = (remainingByTeam[m.homeTeamId] ?? 0) + 1;
    remainingByTeam[m.awayTeamId] = (remainingByTeam[m.awayTeamId] ?? 0) + 1;
  }
  const annotated = standingsEnhanced
    ? annotateContention(standings, cfg.playoffSpots, remainingByTeam, cfg.config.win)
    : standings.map((r) => ({ ...r, inPlayoffs: false, eliminated: false }));

  // Event-scoped announcements (announcementsCms flag): show this competition's
  // announcements; managers (commissioner/admin) additionally see drafts.
  const announcementsOn = isEnabled("announcementsCms", env as unknown as Record<string, unknown>, await flagOverrides(db));
  const compAnnouncements = announcementsOn
    ? (await db.select().from(announcements).where(eq(announcements.competitionId, comp.id)).orderBy(desc(announcements.createdAt)))
        .filter((a) => a.published || canManage)
        .map((a) => ({ id: a.id, title: a.title, body: a.body, published: a.published, date: a.createdAt.toISOString().slice(0, 10) }))
    : [];

  return {
    id: comp.id,
    name: comp.name,
    type: comp.type,
    format: comp.format,
    canManage,
    standingsEnhanced,
    standingsConfig: { ...cfg.config, playoffSpots: cfg.playoffSpots },
    participants: teamRows.map((t) => ({
      id: t.id,
      name: t.displayName,
      coach: handleById.get(t.ownerId) ?? "—",
      coachId: t.ownerId,
      ctv: ctvByTeam.get(t.id) ?? 0,
    })),
    standingRows: annotated.map((r) => ({
      rank: r.rank,
      teamId: r.teamId,
      name: nameById.get(r.teamId) ?? r.teamId,
      played: r.played,
      record: `${r.won}-${r.drawn}-${r.lost}`,
      td: `${r.touchdownsFor}-${r.touchdownsAgainst}`,
      points: r.points,
      inPlayoffs: r.inPlayoffs,
      eliminated: r.eliminated,
    })),
    hasGames,
    fixtures: matchRowsScoped.map((m) => ({
      id: m.id,
      home: nameById.get(m.homeTeamId) ?? m.homeTeamId,
      away: nameById.get(m.awayTeamId) ?? m.awayTeamId,
      score:
        m.state === "committed" && m.homeScore !== null && m.awayScore !== null
          ? `${m.homeScore} – ${m.awayScore}`
          : null,
      state: m.state,
      round: m.round,
    })),
    hasFixtures: matchRowsScoped.length > 0,
    availableTeams: eligibleFreeTeams.map((t) => ({ id: t.id, displayName: t.displayName })),
    seasonsOn,
    seasons: seasonList,
    selectedSeasonId,
    announcementsOn,
    announcements: compAnnouncements,
  };
}

export async function action({ params, request, context }: Route.ActionArgs) {
  const env = context.cloudflare.env;
  const { ctx } = await requireAuthContext(request, env);
  // Only a commissioner of THIS competition (or an admin) may manage it.
  if (!canManageCompetition(ctx, params.id)) {
    throw new Response("Forbidden", { status: 403 });
  }

  const db = getDb(env);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");

  // Event-scoped announcements: authorized by canManageAnnouncement for THIS
  // competition (commissioner of it, or admin).
  if (intent === "add-announcement") {
    if (!canManageAnnouncement(ctx, { competitionId: params.id })) {
      throw new Response("Forbidden", { status: 403 });
    }
    const title = String(form.get("title") ?? "").trim();
    if (!title) return { error: "Announcement title required." };
    await db.insert(announcements).values({
      title,
      body: String(form.get("body") ?? ""),
      published: form.get("published") === "on",
      competitionId: params.id,
    });
    return { ok: "Announcement posted." };
  }
  if (intent === "del-announcement") {
    if (!canManageAnnouncement(ctx, { competitionId: params.id })) {
      throw new Response("Forbidden", { status: 403 });
    }
    const id = String(form.get("id") ?? "");
    // Only delete an announcement that belongs to THIS competition.
    await db.delete(announcements).where(and(eq(announcements.id, id), eq(announcements.competitionId, params.id)));
    return { ok: "Announcement deleted." };
  }

  // New fixtures attach to the current season when the seasons feature is on.
  const seasonsOn = isEnabled("seasons", env as unknown as Record<string, unknown>, await flagOverrides(db));
  const currentSeasonId = seasonsOn
    ? (await db.query.seasons.findFirst({ where: and(eq(seasons.competitionId, params.id), eq(seasons.isCurrent, true)) }))?.id ?? null
    : null;

  if (intent === "standings-config") {
    const comp = await db.query.competitions.findFirst({ where: eq(competitions.id, params.id) });
    if (!comp) return { error: "Not found." };
    const num = (k: string, d: number) => {
      const v = Number(form.get(k));
      return Number.isFinite(v) ? v : d;
    };
    const settings = {
      ...comp.settings,
      standings: {
        win: num("win", 3),
        draw: num("draw", 1),
        loss: num("loss", 0),
        tiebreakers: DEFAULT_STANDINGS_CONFIG.tiebreakers,
        playoffSpots: Math.max(0, num("playoffSpots", 0)),
      },
    };
    await db.update(competitions).set({ settings, updatedAt: new Date() }).where(eq(competitions.id, params.id));
    return { ok: "Standings settings saved." };
  }

  if (intent === "add-team") {
    const teamId = String(form.get("teamId") ?? "");
    if (!teamId) return { error: "Pick a team to add." };
    const comp = await db.query.competitions.findFirst({ where: eq(competitions.id, params.id) });
    const team = await db.query.teams.findFirst({ where: eq(teams.id, teamId) });
    if (!comp || !team) return { error: "Not found." };
    // BB2025 guard: a drafted league team can't enter a tournament (and v.v.).
    if (!canEnterCompetition(team.mode, comp.type)) {
      return { error: `A ${team.mode} team can't be entered in a ${comp.type}.` };
    }
    await db
      .update(teams)
      .set({ competitionId: params.id, updatedAt: new Date() })
      .where(eq(teams.id, teamId));
    return { ok: "Team added." };
  }

  if (intent === "generate-fixtures") {
    const existing = await db
      .select({ id: matches.id, seasonId: matches.seasonId })
      .from(matches)
      .where(eq(matches.competitionId, params.id));
    // With seasons, "already generated" is per current season.
    const inScope = seasonsOn ? existing.filter((e) => e.seasonId === currentSeasonId) : existing;
    if (inScope.length > 0) {
      return { error: "Fixtures already exist for this season — remove them first." };
    }
    const compTeams = await db
      .select({ id: teams.id })
      .from(teams)
      .where(eq(teams.competitionId, params.id));
    if (compTeams.length < 2) {
      return { error: "Add at least two teams before generating fixtures." };
    }
    const fixtures = roundRobin(compTeams.map((t) => t.id));
    await db.insert(matches).values(
      fixtures.map((f) => ({
        competitionId: params.id,
        seasonId: currentSeasonId,
        homeTeamId: f.homeTeamId,
        awayTeamId: f.awayTeamId,
        round: f.round,
        state: "scheduled" as const,
      })),
    );
    return { ok: `Generated ${fixtures.length} fixtures.` };
  }

  if (intent === "add-fixture") {
    const homeTeamId = String(form.get("homeTeamId") ?? "");
    const awayTeamId = String(form.get("awayTeamId") ?? "");
    if (!homeTeamId || !awayTeamId || homeTeamId === awayTeamId) {
      return { error: "Pick two different teams for the fixture." };
    }
    await db.insert(matches).values({
      competitionId: params.id,
      seasonId: currentSeasonId,
      homeTeamId,
      awayTeamId,
      state: "scheduled",
    });
    return { ok: "Fixture added." };
  }

  return { error: "Unknown action." };
}

function stateLabel(state: string): string {
  return state.replace(/_/g, " ");
}

export default function CompetitionDetail({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const c = loaderData;
  const divisionsOn = useFlag("divisions");
  const scheduleOn = useFlag("scheduleEditor");
  const playoffsOn = useFlag("playoffs");
  const coachPagesOn = useFlag("coachPages");
  const coaches = coachPagesOn
    ? [...new Map(c.participants.map((p) => [p.coachId, p.coach])).entries()]
    : [];
  return (
    <div className="space-y-8">
      <div>
        <Link to="/" className="text-sm text-muted hover:text-gold">
          ← Home
        </Link>
        <div className="mt-2 flex flex-wrap items-baseline gap-3">
          <h1 className="text-2xl font-bold text-blood-bright">{c.name}</h1>
          <span className="rounded bg-surface-2 px-2 py-0.5 text-xs text-gold">
            {TYPE_LABEL[c.type] ?? c.type}
          </span>
          {c.format && <span className="text-sm text-muted">{c.format}</span>}
          {c.canManage && (
            <span className="rounded bg-surface-2 px-2 py-0.5 text-xs text-gold">
              You commission this
            </span>
          )}
          {divisionsOn && (
            <Link
              to={`/competitions/${c.id}/divisions`}
              className="rounded border border-line px-2 py-0.5 text-xs hover:border-gold hover:text-gold"
            >
              Divisions
            </Link>
          )}
          {scheduleOn && c.canManage && (
            <Link
              to={`/competitions/${c.id}/schedule`}
              className="rounded border border-line px-2 py-0.5 text-xs hover:border-gold hover:text-gold"
            >
              Schedule
            </Link>
          )}
          {playoffsOn && (
            <Link
              to={`/competitions/${c.id}/playoffs`}
              className="rounded border border-line px-2 py-0.5 text-xs hover:border-gold hover:text-gold"
            >
              Playoffs
            </Link>
          )}
          {c.seasonsOn && (
            <Link
              to={`/competitions/${c.id}/seasons`}
              className="rounded border border-line px-2 py-0.5 text-xs hover:border-gold hover:text-gold"
            >
              Seasons
            </Link>
          )}
        </div>
        {c.seasonsOn && c.seasons.length > 0 && (
          <Form method="get" className="mt-2 flex items-center gap-2 text-xs">
            <label className="text-muted">Season</label>
            <select
              name="season"
              defaultValue={c.selectedSeasonId ?? ""}
              className="rounded border border-line bg-surface px-2 py-1"
            >
              {c.seasons.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.isCurrent ? " (current)" : ""}
                </option>
              ))}
            </select>
            <button className="rounded border border-line px-2 py-1 hover:border-gold hover:text-gold">View</button>
          </Form>
        )}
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

      {c.announcementsOn && (c.announcements.length > 0 || c.canManage) && (
        <section>
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">Announcements</h2>
          <div className="space-y-3">
            {c.announcements.length === 0 && <p className="text-sm text-muted">None.</p>}
            {c.announcements.map((a) => (
              <article key={a.id} className="rounded-lg border border-line bg-surface p-4">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold text-parchment">
                    {a.title} {!a.published && <span className="text-xs text-muted">(draft)</span>}
                  </h3>
                  {c.canManage && (
                    <Form method="post">
                      <input type="hidden" name="intent" value="del-announcement" />
                      <input type="hidden" name="id" value={a.id} />
                      <button className="text-xs text-muted hover:text-blood-bright">delete</button>
                    </Form>
                  )}
                </div>
                <div className="text-xs text-muted">{a.date}</div>
                <div className="mt-2"><Markdown source={a.body} /></div>
              </article>
            ))}
            {c.canManage && (
              <Form method="post" className="space-y-2 rounded-lg border border-line bg-surface p-3 text-sm">
                <input type="hidden" name="intent" value="add-announcement" />
                <input name="title" placeholder="Announcement title" className="w-full rounded border border-line bg-pitch px-2 py-1" />
                <textarea name="body" placeholder="Body (Markdown)" rows={2} className="w-full rounded border border-line bg-pitch px-2 py-1" />
                <label className="text-muted"><input type="checkbox" name="published" defaultChecked /> published</label>
                <button className="ml-2 rounded border border-line px-3 py-1 hover:border-gold hover:text-gold">Post announcement</button>
              </Form>
            )}
          </div>
        </section>
      )}

      {c.canManage && (
        <section className="rounded-lg border border-line bg-surface p-4">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted">
            Manage
          </h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Form method="post" className="flex items-end gap-2">
              <input type="hidden" name="intent" value="add-team" />
              <label className="flex-1 text-sm">
                <span className="block text-muted">Add a free-agent team</span>
                <select
                  name="teamId"
                  className="mt-1 w-full rounded border border-line bg-pitch px-2 py-1"
                >
                  <option value="">Choose…</option>
                  {c.availableTeams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.displayName}
                    </option>
                  ))}
                </select>
              </label>
              <button className="rounded border border-line px-3 py-1 text-sm hover:border-gold hover:text-gold">
                Add
              </button>
            </Form>

            <Form method="post" className="flex items-end">
              <input type="hidden" name="intent" value="generate-fixtures" />
              <button
                disabled={c.hasFixtures}
                className="rounded border border-line px-3 py-1 text-sm hover:border-gold hover:text-gold disabled:opacity-40"
              >
                {c.hasFixtures
                  ? "Fixtures generated"
                  : "Generate round-robin fixtures"}
              </button>
            </Form>
          </div>
        </section>
      )}

      <section>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted">
          Standings
        </h2>
        {!c.hasGames ? (
          <p className="text-sm text-muted">
            No games played yet — standings appear once results are committed.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-line">
            <table className="w-full min-w-[520px] text-sm">
              <thead className="bg-surface-2 text-left text-xs uppercase text-muted">
                <tr>
                  <th className="px-3 py-2">#</th>
                  <th className="px-3 py-2">Team</th>
                  <th className="px-3 py-2 text-center">P</th>
                  <th className="px-3 py-2 text-center">W-D-L</th>
                  <th className="px-3 py-2 text-center">TD</th>
                  <th className="px-3 py-2 text-center">Pts</th>
                </tr>
              </thead>
              <tbody>
                {c.standingRows.map((r) => (
                  <tr
                    key={r.teamId}
                    className={`border-t border-line odd:bg-surface even:bg-pitch ${
                      r.inPlayoffs ? "bg-emerald-950/30" : ""
                    } ${r.eliminated ? "opacity-50" : ""}`}
                  >
                    <td className="px-3 py-2 text-muted">{r.rank}</td>
                    <td className="px-3 py-2">
                      <Link
                        to={`/teams/${r.teamId}`}
                        className={`hover:text-gold ${
                          r.inPlayoffs ? "font-bold text-emerald-300" : "text-parchment"
                        } ${r.eliminated ? "line-through" : ""}`}
                      >
                        {r.name}
                      </Link>
                    </td>
                    <td className="px-3 py-2 text-center">{r.played}</td>
                    <td className="px-3 py-2 text-center">{r.record}</td>
                    <td className="px-3 py-2 text-center">{r.td}</td>
                    <td className="px-3 py-2 text-center font-semibold text-gold">
                      {r.points}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {c.standingsEnhanced && c.canManage && (
          <Form method="post" className="mt-3 flex flex-wrap items-end gap-2 text-xs">
            <input type="hidden" name="intent" value="standings-config" />
            {(["win", "draw", "loss", "playoffSpots"] as const).map((k) => (
              <label key={k} className="text-muted">
                {k}
                <input
                  type="number"
                  name={k}
                  defaultValue={c.standingsConfig[k]}
                  className="ml-1 w-16 rounded border border-line bg-surface px-1 py-0.5"
                />
              </label>
            ))}
            <button className="rounded border border-line px-2 py-1 hover:border-gold hover:text-gold">
              Save standings settings
            </button>
          </Form>
        )}
        {c.standingsEnhanced && (
          <p className="mt-2 text-xs text-muted">
            Bold/green = in playoff contention (top {c.standingsConfig.playoffSpots});
            struck-through = eliminated.
          </p>
        )}
      </section>

      {coachPagesOn && coaches.length > 0 && (
        <section>
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted">
            Coaches
          </h2>
          <div className="flex flex-wrap gap-2 text-sm">
            {coaches.map(([id, handle]) => (
              <Link key={id} to={`/coaches/${id}`} className="rounded border border-line px-2 py-0.5 hover:border-gold hover:text-gold">
                {handle}
              </Link>
            ))}
          </div>
        </section>
      )}

      <section>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted">
          Teams
        </h2>
        {c.participants.length === 0 ? (
          <p className="text-sm text-muted">No teams entered yet.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {c.participants.map((p) => (
              <Link
                key={p.id}
                to={`/teams/${p.id}`}
                className="flex items-center justify-between rounded-lg border border-line bg-surface px-5 py-4 hover:border-gold"
              >
                <div className="min-w-0">
                  <div className="truncate font-semibold text-parchment">
                    {p.name}
                  </div>
                  <div className="mt-0.5 text-xs text-muted">{p.coach}</div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-xs text-muted">CTV</div>
                  <div className="font-semibold text-gold">{gp(p.ctv)}</div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>

      <section>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted">
          Fixtures
        </h2>
        {c.fixtures.length === 0 ? (
          <p className="text-sm text-muted">
            No fixtures yet.
            {c.canManage && " Generate a round-robin above."}
          </p>
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line">
            {c.fixtures.map((f) => (
              <li key={f.id}>
                <Link
                  to={`/matches/${f.id}`}
                  className="flex items-center justify-between px-4 py-2 text-sm hover:bg-surface"
                >
                  <span className="text-parchment">
                    {f.round ? (
                      <span className="mr-2 text-muted">R{f.round}</span>
                    ) : null}
                    {f.home} <span className="text-muted">vs</span> {f.away}
                  </span>
                  <span className="text-muted">
                    {f.score ?? stateLabel(f.state)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
