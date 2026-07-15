import { Form, Link, data, redirect } from "react-router";
import { and, eq } from "drizzle-orm";

import type { Route } from "./+types/competition-playoffs";
import { canManageCompetition } from "~/lib/authz/authz.ts";
import { getOptionalAuthContext, requireAuthContext } from "~/lib/authz/guards.server.ts";
import { getDb } from "~/lib/db/index.ts";
import { competitions, matches, teams } from "~/lib/db/schema.ts";
import { playoffGames, playoffs } from "~/lib/db/schema/features.ts";
import { requireFlag } from "~/lib/flags.server.ts";
import { computeStandings } from "~/lib/standings.ts";
import { firstRoundPairs, isPowerOfTwo, parentSlot, totalRounds } from "~/lib/playoffs.ts";

export function meta(_: Route.MetaArgs) {
  return [{ title: "Playoffs — Bloodcobbler" }];
}

export async function loader({ params, request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  await requireFlag("playoffs", env, db);

  const comp = await db.query.competitions.findFirst({ where: eq(competitions.id, params.id) });
  if (!comp) throw data("Competition not found.", { status: 404 });
  const auth = await getOptionalAuthContext(request, env);
  const canManage = auth ? canManageCompetition(auth.ctx, comp.id) : false;

  const teamRows = await db.select({ id: teams.id, name: teams.displayName }).from(teams).where(eq(teams.competitionId, comp.id));
  const nameById = new Map(teamRows.map((t) => [t.id, t.name]));
  const pos = await db.select().from(playoffs).where(eq(playoffs.competitionId, comp.id));

  const brackets = await Promise.all(
    pos.map(async (p) => {
      const g = await db.select().from(playoffGames).where(eq(playoffGames.playoffId, p.id));
      const rounds: { round: number; games: { id: string; home: string; away: string; winner: string | null; homeTeamId: string | null; awayTeamId: string | null }[] }[] = [];
      for (let r = 1; r <= totalRounds(p.size); r++) {
        rounds.push({
          round: r,
          games: g
            .filter((x) => x.round === r)
            .sort((a, b) => a.matchIndex - b.matchIndex)
            .map((x) => ({
              id: x.id,
              home: x.homeTeamId ? nameById.get(x.homeTeamId) ?? "?" : "—",
              away: x.awayTeamId ? nameById.get(x.awayTeamId) ?? "?" : "—",
              winner: x.winnerTeamId,
              homeTeamId: x.homeTeamId,
              awayTeamId: x.awayTeamId,
            })),
        });
      }
      return { id: p.id, name: p.name, size: p.size, rounds };
    }),
  );

  return { id: comp.id, name: comp.name, canManage, teamCount: teamRows.length, brackets };
}

export async function action({ params, request, context }: Route.ActionArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  await requireFlag("playoffs", env, db);
  const { ctx } = await requireAuthContext(request, env);
  if (!canManageCompetition(ctx, params.id)) throw new Response("Forbidden", { status: 403 });
  const back = redirect(`/competitions/${params.id}/playoffs`);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");

  if (intent === "create") {
    const name = String(form.get("name") ?? "Playoffs").trim() || "Playoffs";
    const size = Number(form.get("size") ?? 0);
    const seedFrom = String(form.get("seedFrom") ?? "top");
    if (!isPowerOfTwo(size)) return { error: "Size must be 2, 4, 8, or 16." };

    const teamRows = await db.select({ id: teams.id }).from(teams).where(eq(teams.competitionId, params.id));
    const matchRows = await db
      .select({ homeTeamId: matches.homeTeamId, awayTeamId: matches.awayTeamId, homeScore: matches.homeScore, awayScore: matches.awayScore, state: matches.state })
      .from(matches)
      .where(eq(matches.competitionId, params.id));
    const standings = computeStandings(teamRows.map((t) => t.id), matchRows);
    if (standings.length < size) return { error: `Need at least ${size} teams.` };
    const seedTeams = seedFrom === "bottom" ? standings.slice(-size) : standings.slice(0, size);
    const ids = seedTeams.map((r) => r.teamId);

    const inserted = await db.insert(playoffs).values({ competitionId: params.id, name, size }).returning();
    const playoffId = inserted[0]!.id;

    const rows: { playoffId: string; round: number; matchIndex: number; homeTeamId: string | null; awayTeamId: string | null }[] = [];
    firstRoundPairs(size).forEach(([hs, ls], i) => {
      rows.push({ playoffId, round: 1, matchIndex: i, homeTeamId: ids[hs - 1] ?? null, awayTeamId: ids[ls - 1] ?? null });
    });
    for (let r = 2; r <= totalRounds(size); r++) {
      const count = size / 2 ** r;
      for (let i = 0; i < count; i++) rows.push({ playoffId, round: r, matchIndex: i, homeTeamId: null, awayTeamId: null });
    }
    await db.insert(playoffGames).values(rows);
    return back;
  }

  if (intent === "set-winner") {
    const gameId = String(form.get("gameId") ?? "");
    const winnerTeamId = String(form.get("winnerTeamId") ?? "");
    const game = await db.query.playoffGames.findFirst({ where: eq(playoffGames.id, gameId) });
    if (!game || !winnerTeamId) return { error: "Bad winner." };
    const p = await db.query.playoffs.findFirst({ where: eq(playoffs.id, game.playoffId) });
    if (!p) return { error: "No playoff." };
    await db.update(playoffGames).set({ winnerTeamId }).where(eq(playoffGames.id, gameId));

    // Advance to the parent game (if any).
    const parentRound = game.round + 1;
    if (parentRound <= totalRounds(p.size)) {
      const { parentIndex, slot } = parentSlot(game.matchIndex);
      const set = slot === "home" ? { homeTeamId: winnerTeamId } : { awayTeamId: winnerTeamId };
      await db
        .update(playoffGames)
        .set(set)
        .where(and(eq(playoffGames.playoffId, p.id), eq(playoffGames.round, parentRound), eq(playoffGames.matchIndex, parentIndex)));
    }
    return back;
  }

  if (intent === "delete") {
    await db.delete(playoffs).where(eq(playoffs.id, String(form.get("id") ?? "")));
    return back;
  }
  return { error: "Unknown action." };
}

export default function CompetitionPlayoffs({ loaderData, actionData }: Route.ComponentProps) {
  const d = loaderData;
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Link to={`/competitions/${d.id}`} className="text-sm text-muted hover:text-gold">← {d.name}</Link>
      <h1 className="text-2xl font-bold text-blood-bright">Playoffs</h1>
      {actionData?.error && <p className="text-sm text-blood-bright">{actionData.error}</p>}

      {d.brackets.length === 0 && <p className="text-sm text-muted">No playoffs yet.</p>}
      {d.brackets.map((b) => (
        <section key={b.id} className="rounded-lg border border-line bg-surface p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-parchment">{b.name} (size {b.size})</h2>
            {d.canManage && (
              <Form method="post"><input type="hidden" name="intent" value="delete" /><input type="hidden" name="id" value={b.id} />
                <button className="text-xs text-muted hover:text-blood-bright">delete</button>
              </Form>
            )}
          </div>
          <div className="mt-2 flex gap-6 overflow-x-auto">
            {b.rounds.map((r) => (
              <div key={r.round} className="min-w-[180px] space-y-2">
                <div className="text-xs uppercase text-muted">Round {r.round}</div>
                {r.games.map((g) => (
                  <div key={g.id} className="rounded border border-line p-2 text-sm">
                    <div className={g.winner && g.winner === g.homeTeamId ? "font-bold text-gold" : ""}>{g.home}</div>
                    <div className={g.winner && g.winner === g.awayTeamId ? "font-bold text-gold" : ""}>{g.away}</div>
                    {d.canManage && g.homeTeamId && g.awayTeamId && !g.winner && (
                      <div className="mt-1 flex gap-1">
                        {[["home", g.homeTeamId, g.home], ["away", g.awayTeamId, g.away]].map(([, tid, label]) => (
                          <Form key={String(tid)} method="post">
                            <input type="hidden" name="intent" value="set-winner" />
                            <input type="hidden" name="gameId" value={g.id} />
                            <input type="hidden" name="winnerTeamId" value={String(tid)} />
                            <button className="rounded border border-line px-1 text-xs hover:border-gold hover:text-gold">{String(label)} wins</button>
                          </Form>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </section>
      ))}

      {d.canManage && (
        <Form method="post" className="flex flex-wrap items-end gap-2 rounded-lg border border-line bg-surface p-4 text-sm">
          <input type="hidden" name="intent" value="create" />
          <label className="text-muted">Name<input name="name" defaultValue="Playoffs" className="ml-1 rounded border border-line bg-pitch px-2 py-1" /></label>
          <label className="text-muted">Size
            <select name="size" className="ml-1 rounded border border-line bg-pitch px-2 py-1">
              {[2, 4, 8, 16].map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <label className="text-muted">Seed from
            <select name="seedFrom" className="ml-1 rounded border border-line bg-pitch px-2 py-1">
              <option value="top">Top of table</option>
              <option value="bottom">Bottom half</option>
            </select>
          </label>
          <button className="rounded border border-line px-3 py-1 hover:border-gold hover:text-gold">Create bracket</button>
        </Form>
      )}
    </div>
  );
}
