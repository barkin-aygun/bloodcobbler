import { Link, data } from "react-router";
import { eq, inArray } from "drizzle-orm";

import type { Route } from "./+types/competition-detail";
import { getDb } from "~/lib/db/index.ts";
import {
  competitions,
  matches,
  players,
  teams,
  users,
} from "~/lib/db/schema.ts";
import { computeCtv } from "~/lib/teams.ts";
import { computeStandings, totalPlayed } from "~/lib/standings.ts";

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

export async function loader({ params, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);

  const comp = await db.query.competitions.findFirst({
    where: eq(competitions.id, params.id),
  });
  if (!comp) throw data("Competition not found.", { status: 404 });

  const teamRows = await db
    .select()
    .from(teams)
    .where(eq(teams.competitionId, comp.id));
  const teamIds = teamRows.map((t) => t.id);
  const ownerIds = [...new Set(teamRows.map((t) => t.ownerId))];

  const [playerRows, matchRows, ownerRows] = await Promise.all([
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

  const participants = teamRows.map((t) => ({
    id: t.id,
    name: t.displayName,
    coach: handleById.get(t.ownerId) ?? "—",
    ctv: ctvByTeam.get(t.id) ?? 0,
  }));

  const standingRows = standings.map((r) => ({
    rank: r.rank,
    teamId: r.teamId,
    name: nameById.get(r.teamId) ?? r.teamId,
    played: r.played,
    record: `${r.won}-${r.drawn}-${r.lost}`,
    td: `${r.touchdownsFor}-${r.touchdownsAgainst}`,
    points: r.points,
  }));

  const fixtures = matchRows.map((m) => ({
    home: nameById.get(m.homeTeamId) ?? m.homeTeamId,
    away: nameById.get(m.awayTeamId) ?? m.awayTeamId,
    score:
      m.state === "committed" && m.homeScore !== null && m.awayScore !== null
        ? `${m.homeScore} – ${m.awayScore}`
        : null,
    state: m.state,
    round: m.round,
  }));

  return {
    id: comp.id,
    name: comp.name,
    type: comp.type,
    format: comp.format,
    participants,
    standingRows,
    hasGames,
    fixtures,
  };
}

export default function CompetitionDetail({
  loaderData,
}: Route.ComponentProps) {
  const c = loaderData;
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
        </div>
      </div>

      <section>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted">
          Standings
        </h2>
        {!c.hasGames ? (
          <p className="text-sm text-muted">
            No games played yet — standings will appear once results are
            committed.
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

      {c.fixtures.length > 0 && (
        <section>
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted">
            Fixtures
          </h2>
          <ul className="divide-y divide-line rounded-lg border border-line">
            {c.fixtures.map((f, i) => (
              <li
                key={i}
                className="flex items-center justify-between px-4 py-2 text-sm"
              >
                <span className="text-parchment">
                  {f.home} <span className="text-muted">vs</span> {f.away}
                </span>
                <span className="text-muted">
                  {f.score ?? f.state.replace(/_/g, " ")}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
