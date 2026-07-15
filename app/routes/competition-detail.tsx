import { Form, Link, data } from "react-router";
import { and, eq, inArray, isNull } from "drizzle-orm";

import type { Route } from "./+types/competition-detail";
import { canManageCompetition } from "~/lib/authz/authz.ts";
import {
  getOptionalAuthContext,
  requireAuthContext,
} from "~/lib/authz/guards.server.ts";
import { getDb } from "~/lib/db/index.ts";
import { competitions, matches, players, teams, users } from "~/lib/db/schema.ts";
import { computeCtv } from "~/lib/teams.ts";
import { computeStandings, totalPlayed } from "~/lib/standings.ts";
import { roundRobin } from "~/lib/schedule.ts";
import { useFlag } from "~/lib/use-flags.ts";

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
      })
      .from(matches)
      .where(eq(matches.competitionId, comp.id)),
    ownerIds.length
      ? db
          .select({ id: users.id, handle: users.handle })
          .from(users)
          .where(inArray(users.id, ownerIds))
      : Promise.resolve([]),
    // Free-agent teams a commissioner can add.
    canManage
      ? db
          .select({ id: teams.id, displayName: teams.displayName })
          .from(teams)
          .where(isNull(teams.competitionId))
      : Promise.resolve([]),
  ]);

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

  const standings = computeStandings(teamIds, matchRows);
  const hasGames = totalPlayed(standings) > 0;

  return {
    id: comp.id,
    name: comp.name,
    type: comp.type,
    format: comp.format,
    canManage,
    participants: teamRows.map((t) => ({
      id: t.id,
      name: t.displayName,
      coach: handleById.get(t.ownerId) ?? "—",
      ctv: ctvByTeam.get(t.id) ?? 0,
    })),
    standingRows: standings.map((r) => ({
      rank: r.rank,
      teamId: r.teamId,
      name: nameById.get(r.teamId) ?? r.teamId,
      played: r.played,
      record: `${r.won}-${r.drawn}-${r.lost}`,
      td: `${r.touchdownsFor}-${r.touchdownsAgainst}`,
      points: r.points,
    })),
    hasGames,
    fixtures: matchRows.map((m) => ({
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
    hasFixtures: matchRows.length > 0,
    availableTeams: freeTeams,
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

  if (intent === "add-team") {
    const teamId = String(form.get("teamId") ?? "");
    if (!teamId) return { error: "Pick a team to add." };
    await db
      .update(teams)
      .set({ competitionId: params.id, updatedAt: new Date() })
      .where(eq(teams.id, teamId));
    return { ok: "Team added." };
  }

  if (intent === "generate-fixtures") {
    const existing = await db
      .select({ id: matches.id })
      .from(matches)
      .where(eq(matches.competitionId, params.id));
    if (existing.length > 0) {
      return { error: "Fixtures already exist — remove them first (deferred)." };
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
                    className="border-t border-line odd:bg-surface even:bg-pitch"
                  >
                    <td className="px-3 py-2 text-muted">{r.rank}</td>
                    <td className="px-3 py-2">
                      <Link
                        to={`/teams/${r.teamId}`}
                        className="text-parchment hover:text-gold"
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
      </section>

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
