import { Form, Link } from "react-router";
import { and, eq, inArray, or } from "drizzle-orm";

import type { Route } from "./+types/head-to-head";
import { getDb } from "~/lib/db/index.ts";
import { matchEvents, matches, players, teams } from "~/lib/db/schema.ts";
import { MATCH_EVENT_TYPES } from "~/lib/db/events.ts";
import { requireFlag } from "~/lib/flags.server.ts";
import { headToHeadDetail } from "~/lib/stats.ts";

export function meta(_: Route.MetaArgs) {
  return [{ title: "Head-to-head — Bloodcobbler" }];
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  await requireFlag("statsViews", env, db);

  const url = new URL(request.url);
  const a = url.searchParams.get("a") ?? "";
  const b = url.searchParams.get("b") ?? "";

  const teamRows = await db.select({ id: teams.id, name: teams.displayName }).from(teams);
  const nameById = new Map(teamRows.map((t) => [t.id, t.name]));

  let result: null | {
    a: string; b: string; games: number; aWins: number; bWins: number; draws: number;
    aTds: number; bTds: number; aCas: number; bCas: number;
  } = null;

  if (a && b && a !== b) {
    // Committed matches between the two teams.
    const h2hMatches = await db
      .select({ id: matches.id, homeTeamId: matches.homeTeamId, awayTeamId: matches.awayTeamId, homeScore: matches.homeScore, awayScore: matches.awayScore, state: matches.state })
      .from(matches)
      .where(or(and(eq(matches.homeTeamId, a), eq(matches.awayTeamId, b)), and(eq(matches.homeTeamId, b), eq(matches.awayTeamId, a))));
    const detail = headToHeadDetail(a, b, h2hMatches);

    // Casualties inflicted, by the inflicting player's team, in those games.
    const matchIds = h2hMatches.filter((m) => m.state === "committed").map((m) => m.id);
    let aCas = 0;
    let bCas = 0;
    if (matchIds.length) {
      const casEvents = await db
        .select({ playerId: matchEvents.playerId })
        .from(matchEvents)
        .where(and(inArray(matchEvents.matchId, matchIds), eq(matchEvents.type, MATCH_EVENT_TYPES.casualty)));
      const pIds = [...new Set(casEvents.map((e) => e.playerId).filter((x): x is string => !!x))];
      const teamOf = new Map(
        pIds.length ? (await db.select({ id: players.id, teamId: players.teamId }).from(players).where(inArray(players.id, pIds))).map((p) => [p.id, p.teamId]) : [],
      );
      for (const e of casEvents) {
        const t = e.playerId ? teamOf.get(e.playerId) : undefined;
        if (t === a) aCas++;
        else if (t === b) bCas++;
      }
    }
    result = { a: nameById.get(a) ?? a, b: nameById.get(b) ?? b, ...detail, aCas, bCas };
  }

  return { teams: teamRows, a, b, result };
}

export default function HeadToHead({ loaderData }: Route.ComponentProps) {
  const d = loaderData;
  return (
    <div className="mx-auto max-w-xl space-y-6">
      <Link to="/stats" className="text-sm text-muted hover:text-gold">← Stats</Link>
      <h1 className="text-2xl font-bold text-blood-bright">Head-to-head</h1>

      <Form method="get" className="flex flex-wrap items-center gap-2 text-sm">
        <select name="a" defaultValue={d.a} className="rounded border border-line bg-surface px-2 py-1">
          <option value="">Team A…</option>
          {d.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <span className="text-muted">vs</span>
        <select name="b" defaultValue={d.b} className="rounded border border-line bg-surface px-2 py-1">
          <option value="">Team B…</option>
          {d.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <button className="rounded border border-line px-3 py-1 hover:border-gold hover:text-gold">Compare</button>
      </Form>

      {d.result && (
        <section className="rounded-lg border border-line bg-surface p-4">
          <div className="text-center text-lg font-semibold text-parchment">
            {d.result.a} <span className="text-muted">vs</span> {d.result.b}
          </div>
          {d.result.games === 0 ? (
            <p className="mt-2 text-center text-sm text-muted">No committed games between them.</p>
          ) : (
            <table className="mt-3 w-full text-sm">
              <tbody>
                {[
                  ["Games", d.result.games, ""],
                  ["Record (W-D-L)", `${d.result.aWins}-${d.result.draws}-${d.result.bWins}`, `${d.result.bWins}-${d.result.draws}-${d.result.aWins}`],
                  ["Touchdowns", d.result.aTds, d.result.bTds],
                  ["Casualties", d.result.aCas, d.result.bCas],
                ].map(([label, av, bv]) => (
                  <tr key={String(label)} className="border-t border-line">
                    <td className="py-1 text-center font-semibold text-gold">{String(av)}</td>
                    <td className="py-1 text-center text-xs uppercase text-muted">{label}</td>
                    <td className="py-1 text-center font-semibold text-gold">{String(bv)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
    </div>
  );
}
