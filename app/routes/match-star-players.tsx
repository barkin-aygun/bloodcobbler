import { Form, Link, data, redirect } from "react-router";
import { eq, inArray } from "drizzle-orm";

import type { Route } from "./+types/match-star-players";
import { canEditMatch, canManageCompetition, type MatchRef } from "~/lib/authz/authz.ts";
import { requireAuthContext } from "~/lib/authz/guards.server.ts";
import { getDb } from "~/lib/db/index.ts";
import { matches, teams } from "~/lib/db/schema.ts";
import { matchStarPlayers } from "~/lib/db/schema/features.ts";
import { requireFlag } from "~/lib/flags.server.ts";
import { eligibleStars, isStarEligible } from "~/lib/star-players.ts";
import { inducementTreasuryDelta } from "~/lib/inducements.ts";
import { pregameAllowances, spentByTeam } from "~/lib/pregame.server.ts";

export function meta(_: Route.MetaArgs) {
  return [{ title: "Star Players — Bloodcobbler" }];
}

async function loadTeams(db: ReturnType<typeof getDb>, match: { homeTeamId: string; awayTeamId: string }) {
  const rows = await db
    .select()
    .from(teams)
    .where(inArray(teams.id, [match.homeTeamId, match.awayTeamId]));
  return {
    home: rows.find((t) => t.id === match.homeTeamId)!,
    away: rows.find((t) => t.id === match.awayTeamId)!,
  };
}

export async function loader({ params, request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  await requireFlag("starPlayers", env, db);

  const match = await db.query.matches.findFirst({ where: eq(matches.id, params.id) });
  if (!match) throw data("Fixture not found.", { status: 404 });
  const { user, ctx } = await requireAuthContext(request, env);
  const { home, away } = await loadTeams(db, match);

  const ref: MatchRef = {
    competitionId: match.competitionId,
    state: match.state,
    homeOwnerId: home.ownerId,
    awayOwnerId: away.ownerId,
    filedById: match.filedById,
  };
  const isStaff = canManageCompetition(ctx, match.competitionId);
  if (!canEditMatch(ctx, ref) && !isStaff) throw new Response("Forbidden", { status: 403 });

  const myTeam =
    user.id === home.ownerId ? home : user.id === away.ownerId ? away : home;
  const hired = await db
    .select()
    .from(matchStarPlayers)
    .where(eq(matchStarPlayers.matchId, match.id));

  return {
    matchId: match.id,
    editable: match.state !== "committed",
    myTeam: { id: myTeam.id, name: myTeam.displayName },
    choices: eligibleStars(myTeam.teamDefName),
    hired: hired.map((h) => ({
      id: h.id,
      name: h.name,
      cost: h.cost,
      teamName: h.teamId === home.id ? home.displayName : away.displayName,
    })),
  };
}

export async function action({ params, request, context }: Route.ActionArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  await requireFlag("starPlayers", env, db);

  const match = await db.query.matches.findFirst({ where: eq(matches.id, params.id) });
  if (!match) throw data("Fixture not found.", { status: 404 });
  if (match.state === "committed") return { error: "Game already committed." };
  const { user, ctx } = await requireAuthContext(request, env);
  const { home, away } = await loadTeams(db, match);
  const ref: MatchRef = {
    competitionId: match.competitionId,
    state: match.state,
    homeOwnerId: home.ownerId,
    awayOwnerId: away.ownerId,
    filedById: match.filedById,
  };
  const isStaff = canManageCompetition(ctx, match.competitionId);
  if (!canEditMatch(ctx, ref) && !isStaff) throw new Response("Forbidden", { status: 403 });

  const myTeam = user.id === home.ownerId ? home : user.id === away.ownerId ? away : home;
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");

  const allowance = (await pregameAllowances(db, match))[myTeam.id] ?? 0;
  const treasury = myTeam.treasury;

  if (intent === "add") {
    const name = String(form.get("name") ?? "");
    const star = isStarEligible(myTeam.teamDefName, name);
    if (!star) return { error: "That Star Player is not eligible for your team." };
    const oldTotal = await spentByTeam(db, match.id, myTeam.id);
    const delta = inducementTreasuryDelta(oldTotal, star.cost, allowance);
    if (delta > treasury) return { error: "Not enough treasury (after petty cash)." };
    await db.batch([
      db.insert(matchStarPlayers).values({ matchId: match.id, teamId: myTeam.id, name: star.name, cost: star.cost }),
      db.update(teams).set({ treasury: treasury - delta, updatedAt: new Date() }).where(eq(teams.id, myTeam.id)),
    ]);
    return redirect(`/matches/${match.id}/star-players`);
  }
  if (intent === "remove") {
    const id = String(form.get("id") ?? "");
    const item = await db.query.matchStarPlayers.findFirst({ where: eq(matchStarPlayers.id, id) });
    if (!item || item.teamId !== myTeam.id) return { error: "No such hire." };
    const oldTotal = await spentByTeam(db, match.id, myTeam.id);
    const delta = inducementTreasuryDelta(oldTotal, -item.cost, allowance);
    await db.batch([
      db.delete(matchStarPlayers).where(eq(matchStarPlayers.id, id)),
      db.update(teams).set({ treasury: treasury - delta, updatedAt: new Date() }).where(eq(teams.id, myTeam.id)),
    ]);
    return redirect(`/matches/${match.id}/star-players`);
  }
  return { error: "Unknown action." };
}

function gp(n: number) {
  return `${n.toLocaleString()} gp`;
}

export default function MatchStarPlayers({ loaderData }: Route.ComponentProps) {
  const d = loaderData;
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Link to={`/matches/${d.matchId}`} className="text-sm text-muted hover:text-gold">
        ← Fixture
      </Link>
      <h1 className="text-2xl font-bold text-blood-bright">Star Players</h1>

      <section className="rounded-lg border border-line bg-surface p-4">
        <h2 className="text-sm font-semibold text-parchment">Hired</h2>
        <ul className="mt-2 space-y-1 text-sm">
          {d.hired.length === 0 && <li className="text-muted">None.</li>}
          {d.hired.map((h) => (
            <li key={h.id} className="flex items-center justify-between">
              <span>{h.name} — {gp(h.cost)} <span className="text-muted">({h.teamName})</span></span>
              {d.editable && (
                <Form method="post">
                  <input type="hidden" name="intent" value="remove" />
                  <input type="hidden" name="id" value={h.id} />
                  <button className="text-xs text-muted hover:text-blood-bright">remove</button>
                </Form>
              )}
            </li>
          ))}
        </ul>
        {d.editable && (
          <Form method="post" className="mt-3 flex items-center gap-2">
            <input type="hidden" name="intent" value="add" />
            <select name="name" className="rounded border border-line bg-pitch px-2 py-1 text-sm">
              {d.choices.map((c) => (
                <option key={c.name} value={c.name}>{c.name} — {gp(c.cost)}</option>
              ))}
            </select>
            <button className="rounded border border-line px-3 py-1 text-sm hover:border-gold hover:text-gold">
              Hire for {d.myTeam.name}
            </button>
          </Form>
        )}
      </section>
    </div>
  );
}
