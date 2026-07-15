import { Link, data } from "react-router";
import { eq, inArray } from "drizzle-orm";

import type { Route } from "./+types/coach";
import { getDb } from "~/lib/db/index.ts";
import { competitions, matches, players, teams, users } from "~/lib/db/schema.ts";
import { requireFlag } from "~/lib/flags.server.ts";
import { computeCtv } from "~/lib/teams.ts";
import { teamsRecord } from "~/lib/stats.ts";

export function meta({ data }: Route.MetaArgs) {
  return [{ title: data ? `${data.handle} — Bloodcobbler` : "Coach — Bloodcobbler" }];
}

export async function loader({ params, request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  await requireFlag("coachPages", env, db);

  const user = await db.query.users.findFirst({ where: eq(users.id, params.id) });
  if (!user) throw data("Coach not found.", { status: 404 });

  const teamRows = await db.select().from(teams).where(eq(teams.ownerId, user.id));
  const teamIds = teamRows.map((t) => t.id);
  const [playerRows, compRows, matchRows] = await Promise.all([
    teamIds.length
      ? db.select({ teamId: players.teamId, baseCost: players.baseCost, advancements: players.advancements }).from(players).where(inArray(players.teamId, teamIds))
      : Promise.resolve([]),
    db.select({ id: competitions.id, name: competitions.name }).from(competitions),
    db
      .select({ homeTeamId: matches.homeTeamId, awayTeamId: matches.awayTeamId, homeScore: matches.homeScore, awayScore: matches.awayScore, state: matches.state })
      .from(matches),
  ]);
  const compName = new Map(compRows.map((c) => [c.id, c.name]));

  const record = teamsRecord(teamIds, matchRows);
  const teamCards = teamRows.map((t) => ({
    id: t.id,
    name: t.displayName,
    def: t.teamDefName,
    competition: t.competitionId ? compName.get(t.competitionId) ?? null : null,
    ctv: computeCtv(
      { teamDefName: t.teamDefName, rerolls: t.rerolls, assistantCoaches: t.assistantCoaches, cheerleaders: t.cheerleaders, apothecary: t.apothecary },
      playerRows.filter((p) => p.teamId === t.id).map((p) => ({ baseCost: p.baseCost, advancements: p.advancements })),
    ),
  }));

  return { handle: user.handle, role: user.role, record, teams: teamCards };
}

function gp(n: number) {
  return `${n.toLocaleString()} gp`;
}

export default function Coach({ loaderData }: Route.ComponentProps) {
  const d = loaderData;
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Link to="/" className="text-sm text-muted hover:text-gold">← Home</Link>
      <div>
        <h1 className="text-2xl font-bold text-blood-bright">{d.handle}</h1>
        <p className="text-sm text-muted">
          Coach record (all teams): {d.record.wins}-{d.record.draws}-{d.record.losses}
        </p>
      </div>

      <section>
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">Teams</h2>
        {d.teams.length === 0 ? (
          <p className="text-sm text-muted">No teams.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {d.teams.map((t) => (
              <Link key={t.id} to={`/teams/${t.id}`} className="rounded-lg border border-line bg-surface px-4 py-3 hover:border-gold">
                <div className="font-semibold text-parchment">{t.name}</div>
                <div className="text-xs text-muted">{t.def} · {t.competition ?? "Free agent"} · CTV {gp(t.ctv)}</div>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
