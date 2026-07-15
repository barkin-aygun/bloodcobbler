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
import {
  firstRoundPairs,
  isPowerOfTwo,
  losersAdvance,
  losersLadder,
  parentSlot,
  totalLosersRounds,
  totalRounds,
  wbLoserDrop,
} from "~/lib/playoffs.ts";

export function meta(_: Route.MetaArgs) {
  return [{ title: "Playoffs — Bloodcobbler" }];
}

function bracketRounds(
  numRounds: number,
  games: (typeof playoffGames.$inferSelect)[],
  bracket: string,
  nameById: Map<string, string>,
) {
  const rounds: { round: number; games: { id: string; home: string; away: string; homeTeamId: string | null; awayTeamId: string | null; winner: string | null }[] }[] = [];
  for (let r = 1; r <= numRounds; r++) {
    rounds.push({
      round: r,
      games: games
        .filter((g) => g.bracket === bracket && g.round === r)
        .sort((a, b) => a.matchIndex - b.matchIndex)
        .map((g) => ({
          id: g.id,
          home: g.homeTeamId ? nameById.get(g.homeTeamId) ?? "?" : "—",
          away: g.awayTeamId ? nameById.get(g.awayTeamId) ?? "?" : "—",
          homeTeamId: g.homeTeamId,
          awayTeamId: g.awayTeamId,
          winner: g.winnerTeamId,
        })),
    });
  }
  return rounds;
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
      return {
        id: p.id,
        name: p.name,
        size: p.size,
        losers: p.losers,
        grandFinal: p.grandFinal,
        winners: bracketRounds(totalRounds(p.size), g, "winners", nameById),
        losersRounds: p.grandFinal
          ? bracketRounds(totalLosersRounds(p.size), g, "losers", nameById)
          : p.losers && p.size >= 4
            ? bracketRounds(totalRounds(p.size / 2), g, "losers", nameById)
            : [],
        finalRounds: p.grandFinal ? bracketRounds(1, g, "final", nameById) : [],
      };
    }),
  );

  return { id: comp.id, name: comp.name, canManage, teams: teamRows, brackets };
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
    const mode = String(form.get("mode") ?? "single"); // single | consolation | double
    const grandFinal = mode === "double" && size >= 4;
    const losers = (mode === "consolation" || mode === "double") && size >= 4;
    if (!isPowerOfTwo(size)) return { error: "Size must be 2, 4, 8, or 16." };

    let ids: (string | null)[] = new Array(size).fill(null);
    if (seedFrom !== "manual") {
      const teamRows = await db.select({ id: teams.id }).from(teams).where(eq(teams.competitionId, params.id));
      const matchRows = await db
        .select({ homeTeamId: matches.homeTeamId, awayTeamId: matches.awayTeamId, homeScore: matches.homeScore, awayScore: matches.awayScore, state: matches.state })
        .from(matches)
        .where(eq(matches.competitionId, params.id));
      const standings = computeStandings(teamRows.map((t) => t.id), matchRows);
      if (standings.length < size) return { error: `Need at least ${size} teams (or use manual seeding).` };
      const seedTeams = seedFrom === "bottom" ? standings.slice(-size) : standings.slice(0, size);
      ids = seedTeams.map((r) => r.teamId);
    }

    const inserted = await db.insert(playoffs).values({ competitionId: params.id, name, size, losers, grandFinal }).returning();
    const playoffId = inserted[0]!.id;

    const rows: { playoffId: string; bracket: string; round: number; matchIndex: number; homeTeamId: string | null; awayTeamId: string | null }[] = [];
    firstRoundPairs(size).forEach(([hs, ls], i) => {
      rows.push({ playoffId, bracket: "winners", round: 1, matchIndex: i, homeTeamId: ids[hs - 1] ?? null, awayTeamId: ids[ls - 1] ?? null });
    });
    for (let r = 2; r <= totalRounds(size); r++) {
      for (let i = 0; i < size / 2 ** r; i++) rows.push({ playoffId, bracket: "winners", round: r, matchIndex: i, homeTeamId: null, awayTeamId: null });
    }
    if (grandFinal) {
      // Full double-elim losers ladder (2R−2 rounds).
      for (const { round, count } of losersLadder(size)) {
        for (let i = 0; i < count; i++) rows.push({ playoffId, bracket: "losers", round, matchIndex: i, homeTeamId: null, awayTeamId: null });
      }
      rows.push({ playoffId, bracket: "final", round: 1, matchIndex: 0, homeTeamId: null, awayTeamId: null });
    } else if (losers) {
      // Simplified consolation: single-elim among the round-1 losers.
      const lsize = size / 2;
      for (let r = 1; r <= totalRounds(lsize); r++) {
        for (let i = 0; i < lsize / 2 ** r; i++) rows.push({ playoffId, bracket: "losers", round: r, matchIndex: i, homeTeamId: null, awayTeamId: null });
      }
    }
    await db.insert(playoffGames).values(rows);
    return back;
  }

  if (intent === "seed-slot") {
    const gameId = String(form.get("gameId") ?? "");
    const slot = String(form.get("slot") ?? "home");
    const teamId = String(form.get("teamId") ?? "") || null;
    await db.update(playoffGames).set(slot === "home" ? { homeTeamId: teamId } : { awayTeamId: teamId }).where(eq(playoffGames.id, gameId));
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

    const loserTeamId = game.homeTeamId === winnerTeamId ? game.awayTeamId : game.homeTeamId;
    const setSlot = (bracket: string, round: number, matchIndex: number, slot: "home" | "away", teamId: string) =>
      db.update(playoffGames).set(slot === "home" ? { homeTeamId: teamId } : { awayTeamId: teamId })
        .where(and(eq(playoffGames.playoffId, p.id), eq(playoffGames.bracket, bracket), eq(playoffGames.round, round), eq(playoffGames.matchIndex, matchIndex)));

    if (game.bracket === "winners") {
      // Advance the winner within the winners bracket.
      if (game.round < totalRounds(p.size)) {
        const { parentIndex, slot } = parentSlot(game.matchIndex);
        await setSlot("winners", game.round + 1, parentIndex, slot, winnerTeamId);
      } else if (p.grandFinal) {
        await setSlot("final", 1, 0, "home", winnerTeamId); // winners champ
      }
      // Route the loser into the losers bracket.
      if (loserTeamId && p.grandFinal) {
        const drop = wbLoserDrop(game.round, game.matchIndex);
        await setSlot("losers", drop.lbRound, drop.matchIndex, drop.slot, loserTeamId);
      } else if (loserTeamId && p.losers && game.round === 1) {
        const { parentIndex, slot } = parentSlot(game.matchIndex);
        await setSlot("losers", 1, parentIndex, slot, loserTeamId);
      }
    } else if (game.bracket === "losers") {
      if (p.grandFinal) {
        const adv = losersAdvance(game.round, game.matchIndex, totalLosersRounds(p.size));
        if (adv === "champion") await setSlot("final", 1, 0, "away", winnerTeamId);
        else await setSlot("losers", adv.toRound, adv.matchIndex, adv.slot, winnerTeamId);
      } else if (game.round < totalRounds(p.size / 2)) {
        const { parentIndex, slot } = parentSlot(game.matchIndex);
        await setSlot("losers", game.round + 1, parentIndex, slot, winnerTeamId);
      }
    }
    return back;
  }

  if (intent === "delete") {
    await db.delete(playoffs).where(eq(playoffs.id, String(form.get("id") ?? "")));
    return back;
  }
  return { error: "Unknown action." };
}

type Game = { id: string; home: string; away: string; homeTeamId: string | null; awayTeamId: string | null; winner: string | null };

export default function CompetitionPlayoffs({ loaderData, actionData }: Route.ComponentProps) {
  const d = loaderData;

  const GameCard = ({ g }: { g: Game }) => (
    <div className="rounded border border-line p-2 text-sm">
      <div className={g.winner && g.winner === g.homeTeamId ? "font-bold text-gold" : ""}>{g.home}</div>
      <div className={g.winner && g.winner === g.awayTeamId ? "font-bold text-gold" : ""}>{g.away}</div>
      {d.canManage && (!g.homeTeamId || !g.awayTeamId) && (
        <div className="mt-1 space-y-1">
          {(["home", "away"] as const).map((slot) =>
            (slot === "home" ? !g.homeTeamId : !g.awayTeamId) ? (
              <Form key={slot} method="post" className="flex gap-1">
                <input type="hidden" name="intent" value="seed-slot" />
                <input type="hidden" name="gameId" value={g.id} />
                <input type="hidden" name="slot" value={slot} />
                <select name="teamId" className="rounded border border-line bg-pitch px-1 text-xs">
                  <option value="">seed {slot}…</option>
                  {d.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
                <button className="text-xs text-muted hover:text-gold">set</button>
              </Form>
            ) : null,
          )}
        </div>
      )}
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
  );

  const Bracket = ({ rounds, title }: { rounds: { round: number; games: Game[] }[]; title: string }) => (
    <div>
      <div className="text-xs font-semibold uppercase text-muted">{title}</div>
      <div className="mt-1 flex gap-6 overflow-x-auto">
        {rounds.map((r) => (
          <div key={r.round} className="min-w-[180px] space-y-2">
            <div className="text-xs uppercase text-muted">Round {r.round}</div>
            {r.games.map((g) => <GameCard key={g.id} g={g} />)}
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Link to={`/competitions/${d.id}`} className="text-sm text-muted hover:text-gold">← {d.name}</Link>
      <h1 className="text-2xl font-bold text-blood-bright">Playoffs</h1>
      {actionData?.error && <p className="text-sm text-blood-bright">{actionData.error}</p>}

      {d.brackets.length === 0 && <p className="text-sm text-muted">No playoffs yet.</p>}
      {d.brackets.map((b) => (
        <section key={b.id} className="space-y-3 rounded-lg border border-line bg-surface p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-parchment">{b.name} (size {b.size}{b.grandFinal ? ", double-elim" : b.losers ? ", + consolation" : ""})</h2>
            {d.canManage && (
              <Form method="post"><input type="hidden" name="intent" value="delete" /><input type="hidden" name="id" value={b.id} /><button className="text-xs text-muted hover:text-blood-bright">delete</button></Form>
            )}
          </div>
          <Bracket rounds={b.winners} title="Championship" />
          {b.losersRounds.length > 0 && <Bracket rounds={b.losersRounds} title={b.grandFinal ? "Losers bracket" : "Consolation (losers)"} />}
          {b.finalRounds.length > 0 && <Bracket rounds={b.finalRounds} title="Grand final" />}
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
          <label className="text-muted">Seed
            <select name="seedFrom" className="ml-1 rounded border border-line bg-pitch px-2 py-1">
              <option value="top">Top of table</option>
              <option value="bottom">Bottom half</option>
              <option value="manual">Manual</option>
            </select>
          </label>
          <label className="text-muted">Mode
            <select name="mode" className="ml-1 rounded border border-line bg-pitch px-2 py-1">
              <option value="single">Single elimination</option>
              <option value="consolation">+ Consolation (losers)</option>
              <option value="double">Double elimination (grand final)</option>
            </select>
          </label>
          <button className="rounded border border-line px-3 py-1 hover:border-gold hover:text-gold">Create bracket</button>
        </Form>
      )}
    </div>
  );
}
