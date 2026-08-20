import { Form, Link, data, redirect } from "react-router";
import { eq, inArray } from "drizzle-orm";

import type { Route } from "./+types/match-inducements";
import { canEditMatch, canManageCompetition, type MatchRef } from "~/lib/authz/authz.ts";
import { requireAuthContext } from "~/lib/authz/guards.server.ts";
import { getDb } from "~/lib/db/index.ts";
import { matches, players, teams } from "~/lib/db/schema.ts";
import { matchInducements } from "~/lib/db/schema/features.ts";
import { requireFlag } from "~/lib/flags.server.ts";
import { computeCtv } from "~/lib/teams.ts";
import { INDUCEMENT_CATALOG, inducementByName, inducementTreasuryDelta, pettyCash } from "~/lib/inducements.ts";
import { pregameAllowances, spentByTeam } from "~/lib/pregame.server.ts";

export function meta(_: Route.MetaArgs) {
  return [{ title: "Inducements — BB Leagues" }];
}

async function ctvOf(db: ReturnType<typeof getDb>, team: {
  id: string;
  teamDefName: string;
  rerolls: number;
  assistantCoaches: number;
  cheerleaders: number;
  apothecary: boolean;
}) {
  const ps = await db
    .select({
      baseCost: players.baseCost,
      advancements: players.advancements,
      dead: players.dead,
      departed: players.departed,
      firedAt: players.firedAt,
    })
    .from(players)
    .where(eq(players.teamId, team.id));
  return computeCtv(team, ps);
}

export async function loader({ params, request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  await requireFlag("inducements", env, db);

  const match = await db.query.matches.findFirst({ where: eq(matches.id, params.id) });
  if (!match) throw data("Fixture not found.", { status: 404 });
  const { user, ctx } = await requireAuthContext(request, env);

  const teamRows = await db
    .select()
    .from(teams)
    .where(inArray(teams.id, [match.homeTeamId, match.awayTeamId]));
  const home = teamRows.find((t) => t.id === match.homeTeamId)!;
  const away = teamRows.find((t) => t.id === match.awayTeamId)!;

  const ref: MatchRef = {
    competitionId: match.competitionId,
    state: match.state,
    homeOwnerId: home.ownerId,
    awayOwnerId: away.ownerId,
    filedById: match.filedById,
  };
  const isStaff = canManageCompetition(ctx, match.competitionId);
  if (!canEditMatch(ctx, ref) && !isStaff) {
    throw new Response("Forbidden", { status: 403 });
  }

  const [homeCtv, awayCtv] = await Promise.all([ctvOf(db, home), ctvOf(db, away)]);
  const pc = pettyCash(homeCtv, awayCtv);

  const myTeamId =
    user.id === home.ownerId ? home.id : user.id === away.ownerId ? away.id : home.id;

  const rows = await db
    .select()
    .from(matchInducements)
    .where(eq(matchInducements.matchId, match.id));

  const forTeam = (tid: string) => rows.filter((r) => r.teamId === tid);
  const total = (tid: string) =>
    forTeam(tid).reduce((s, r) => s + r.cost * r.qty, 0);

  return {
    matchId: match.id,
    editable: match.state !== "committed",
    catalog: INDUCEMENT_CATALOG,
    home: { id: home.id, name: home.displayName, ctv: homeCtv, items: forTeam(home.id), total: total(home.id) },
    away: { id: away.id, name: away.displayName, ctv: awayCtv, items: forTeam(away.id), total: total(away.id) },
    pettyCash: pc,
    myTeamId,
  };
}

export async function action({ params, request, context }: Route.ActionArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  await requireFlag("inducements", env, db);

  const match = await db.query.matches.findFirst({ where: eq(matches.id, params.id) });
  if (!match) throw data("Fixture not found.", { status: 404 });
  if (match.state === "committed") return { error: "Game already committed." };
  const { user, ctx } = await requireAuthContext(request, env);

  const teamRows = await db
    .select({ id: teams.id, ownerId: teams.ownerId })
    .from(teams)
    .where(inArray(teams.id, [match.homeTeamId, match.awayTeamId]));
  const home = teamRows.find((t) => t.id === match.homeTeamId)!;
  const away = teamRows.find((t) => t.id === match.awayTeamId)!;
  const ref: MatchRef = {
    competitionId: match.competitionId,
    state: match.state,
    homeOwnerId: home.ownerId,
    awayOwnerId: away.ownerId,
    filedById: match.filedById,
  };
  const isStaff = canManageCompetition(ctx, match.competitionId);
  if (!canEditMatch(ctx, ref) && !isStaff) {
    throw new Response("Forbidden", { status: 403 });
  }

  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const teamId = String(form.get("teamId") ?? "");
  // A coach may only buy for a team they own; staff for either participant.
  const ownsTeam = teamId === home.id ? user.id === home.ownerId : user.id === away.ownerId;
  if (![home.id, away.id].includes(teamId) || (!ownsTeam && !isStaff)) {
    throw new Response("Forbidden", { status: 403 });
  }

  const allowances = await pregameAllowances(db, match);
  const allowance = allowances[teamId] ?? 0;
  const treasury = (await db.query.teams.findFirst({ where: eq(teams.id, teamId) }))?.treasury ?? 0;

  if (intent === "add") {
    const name = String(form.get("name") ?? "");
    const def = inducementByName(name);
    if (!def) return { error: "Unknown inducement." };
    const oldTotal = await spentByTeam(db, match.id, teamId);
    const delta = inducementTreasuryDelta(oldTotal, def.cost, allowance);
    if (delta > treasury) return { error: "Not enough treasury (after petty cash)." };
    await db.batch([
      db.insert(matchInducements).values({ matchId: match.id, teamId, name: def.name, cost: def.cost, qty: 1 }),
      db.update(teams).set({ treasury: treasury - delta, updatedAt: new Date() }).where(eq(teams.id, teamId)),
    ]);
    return redirect(`/matches/${match.id}/inducements`);
  }
  if (intent === "remove") {
    const id = String(form.get("id") ?? "");
    const item = await db.query.matchInducements.findFirst({ where: eq(matchInducements.id, id) });
    if (!item || item.teamId !== teamId) return { error: "No such item." };
    const oldTotal = await spentByTeam(db, match.id, teamId);
    const delta = inducementTreasuryDelta(oldTotal, -item.cost * item.qty, allowance); // ≤ 0 (refund)
    await db.batch([
      db.delete(matchInducements).where(eq(matchInducements.id, id)),
      db.update(teams).set({ treasury: treasury - delta, updatedAt: new Date() }).where(eq(teams.id, teamId)),
    ]);
    return redirect(`/matches/${match.id}/inducements`);
  }
  return { error: "Unknown action." };
}

function gp(n: number) {
  return `${n.toLocaleString()} gp`;
}

export default function MatchInducements({ loaderData }: Route.ComponentProps) {
  const d = loaderData;
  const teams = [d.home, d.away];
  return (
    <div className="space-y-6">
      <Link to={`/matches/${d.matchId}`} className="text-sm text-muted hover:text-gold">
        ← Fixture
      </Link>
      <h1 className="text-2xl font-bold text-blood-bright">Inducements</h1>

      <p className="text-sm text-muted">
        Petty cash:{" "}
        {d.pettyCash.underdog
          ? `${d.pettyCash.underdog === "home" ? d.home.name : d.away.name} (underdog) gets ${gp(d.pettyCash.amount)}`
          : "none (Team Values equal)"}
        .
      </p>

      {teams.map((t) => {
        const canEditThis = d.editable && t.id === d.myTeamId;
        return (
          <section key={t.id} className="rounded-lg border border-line bg-surface p-4">
            <h2 className="text-sm font-semibold text-parchment">
              {t.name} — CTV {gp(t.ctv)} · inducements {gp(t.total)}
            </h2>
            <ul className="mt-2 space-y-1 text-sm">
              {t.items.length === 0 && <li className="text-muted">None.</li>}
              {t.items.map((it) => (
                <li key={it.id} className="flex items-center justify-between">
                  <span>
                    {it.name} — {gp(it.cost)}
                  </span>
                  {canEditThis && (
                    <Form method="post">
                      <input type="hidden" name="intent" value="remove" />
                      <input type="hidden" name="teamId" value={t.id} />
                      <input type="hidden" name="id" value={it.id} />
                      <button className="text-xs text-muted hover:text-blood-bright">remove</button>
                    </Form>
                  )}
                </li>
              ))}
            </ul>
            {canEditThis && (
              <Form method="post" className="mt-3 flex items-center gap-2">
                <input type="hidden" name="intent" value="add" />
                <input type="hidden" name="teamId" value={t.id} />
                <select name="name" className="rounded border border-line bg-pitch px-2 py-1 text-sm">
                  {d.catalog.map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.name} — {gp(c.cost)}
                    </option>
                  ))}
                </select>
                <button className="rounded border border-line px-3 py-1 text-sm hover:border-gold hover:text-gold">
                  Add
                </button>
              </Form>
            )}
          </section>
        );
      })}
    </div>
  );
}
