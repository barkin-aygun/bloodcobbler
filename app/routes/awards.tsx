import { Form, Link } from "react-router";
import { eq, inArray } from "drizzle-orm";

import type { Route } from "./+types/awards";
import { getDb } from "~/lib/db/index.ts";
import { matchEvents, matches, players, teams, users } from "~/lib/db/schema.ts";
import { requireFlag } from "~/lib/flags.server.ts";
import { seasonSelectOptions } from "~/lib/seasons.server.ts";
import { tallyPlayerEvents, teamsRecord, type PlayerTally } from "~/lib/stats.ts";

export function meta(_: Route.MetaArgs) {
  return [{ title: "Awards — Bloodcobbler" }];
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  await requireFlag("awards", env, db);

  const seasonId = new URL(request.url).searchParams.get("season") ?? "";
  const seasonOptions = await seasonSelectOptions(db);

  // Scope to a season (by season_id) or all-time.
  const scopedMatches = seasonId
    ? await db.select({ id: matches.id, homeTeamId: matches.homeTeamId, awayTeamId: matches.awayTeamId, homeScore: matches.homeScore, awayScore: matches.awayScore, state: matches.state }).from(matches).where(eq(matches.seasonId, seasonId))
    : await db.select({ id: matches.id, homeTeamId: matches.homeTeamId, awayTeamId: matches.awayTeamId, homeScore: matches.homeScore, awayScore: matches.awayScore, state: matches.state }).from(matches);
  const scopedMatchIds = scopedMatches.map((m) => m.id);

  const [events, playerRows, teamRows, userRows] = await Promise.all([
    seasonId
      ? scopedMatchIds.length
        ? db.select({ playerId: matchEvents.playerId, type: matchEvents.type }).from(matchEvents).where(inArray(matchEvents.matchId, scopedMatchIds))
        : Promise.resolve([])
      : db.select({ playerId: matchEvents.playerId, type: matchEvents.type }).from(matchEvents),
    db.select({ id: players.id, name: players.name, positionName: players.positionName, teamId: players.teamId }).from(players),
    db.select({ id: teams.id, name: teams.displayName, ownerId: teams.ownerId }).from(teams),
    db.select({ id: users.id, handle: users.handle }).from(users),
  ]);
  const matchRows = scopedMatches;

  const tally = tallyPlayerEvents(events);
  const pName = new Map(playerRows.map((p) => [p.id, p.name ?? p.positionName]));

  const bestPlayer = (key: keyof PlayerTally) => {
    let best: { id: string; value: number } | null = null;
    for (const [id, t] of tally) {
      if (t[key] > (best?.value ?? 0)) best = { id, value: t[key] };
    }
    return best ? { name: pName.get(best.id) ?? best.id, value: best.value } : null;
  };

  // Best coach: most wins across their teams.
  const teamsByOwner = new Map<string, string[]>();
  for (const t of teamRows) {
    const list = teamsByOwner.get(t.ownerId) ?? [];
    list.push(t.id);
    teamsByOwner.set(t.ownerId, list);
  }
  const handle = new Map(userRows.map((u) => [u.id, u.handle]));
  let bestCoach: { id: string; wins: number } | null = null;
  for (const [ownerId, ids] of teamsByOwner) {
    const rec = teamsRecord(ids, matchRows);
    if (rec.wins > (bestCoach?.wins ?? 0)) bestCoach = { id: ownerId, wins: rec.wins };
  }

  return {
    seasonId,
    seasonOptions,
    mostTouchdowns: bestPlayer("touchdowns"),
    mostCasualties: bestPlayer("casualties"),
    mostMvps: bestPlayer("mvps"),
    bestCoach: bestCoach ? { id: bestCoach.id, handle: handle.get(bestCoach.id) ?? bestCoach.id, wins: bestCoach.wins } : null,
  };
}

function Card({ title, winner, unit }: { title: string; winner: { name: string; value: number } | null; unit: string }) {
  return (
    <div className="rounded-lg border border-line bg-surface p-5">
      <div className="text-sm font-semibold text-gold">{title}</div>
      {winner ? (
        <div className="mt-1 text-parchment">{winner.name} <span className="text-muted">— {winner.value} {unit}</span></div>
      ) : (
        <div className="mt-1 text-sm text-muted">No data yet.</div>
      )}
    </div>
  );
}

export default function Awards({ loaderData }: Route.ComponentProps) {
  const d = loaderData;
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Link to="/" className="text-sm text-muted hover:text-gold">← Home</Link>
      <h1 className="text-2xl font-bold text-blood-bright">Awards</h1>
      {d.seasonOptions.length > 0 && (
        <Form method="get" className="flex items-center gap-2 text-sm">
          <label className="text-muted">Season</label>
          <select name="season" defaultValue={d.seasonId} className="rounded border border-line bg-surface px-2 py-1">
            <option value="">All-time</option>
            {d.seasonOptions.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
          <button className="rounded border border-line px-3 py-1 hover:border-gold hover:text-gold">Filter</button>
        </Form>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Card title="Golden Boot (most TDs)" winner={d.mostTouchdowns} unit="TDs" />
        <Card title="Most Brutal (most casualties)" winner={d.mostCasualties} unit="cas" />
        <Card title="MVP of MVPs" winner={d.mostMvps} unit="MVPs" />
        <div className="rounded-lg border border-line bg-surface p-5">
          <div className="text-sm font-semibold text-gold">Coach of the Season (most wins)</div>
          {d.bestCoach ? (
            <div className="mt-1 text-parchment">
              <Link to={`/coaches/${d.bestCoach.id}`} className="hover:text-gold">{d.bestCoach.handle}</Link>{" "}
              <span className="text-muted">— {d.bestCoach.wins} wins</span>
            </div>
          ) : (
            <div className="mt-1 text-sm text-muted">No data yet.</div>
          )}
        </div>
      </div>
    </div>
  );
}
