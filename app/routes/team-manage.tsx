import { Form, Link, data, redirect } from "react-router";
import { eq } from "drizzle-orm";

import type { Route } from "./+types/team-manage";
import { canEditTeamRoster } from "~/lib/authz/authz.ts";
import { requireAuthContext } from "~/lib/authz/guards.server.ts";
import { getDb } from "~/lib/db/index.ts";
import { players, teams } from "~/lib/db/schema.ts";
import { requireFlag } from "~/lib/flags.server.ts";
import { getTeam } from "~/data/schema.ts";
import { toEngineTeamDef } from "~/lib/rosters.ts";
import {
  MAX_REROLLS,
  STAFF_COSTS,
  canHire,
  rerollPurchaseCost,
} from "~/lib/roster-management.ts";

export function meta(_: Route.MetaArgs) {
  return [{ title: "Manage team — Bloodcobbler" }];
}

async function load(env: Env, id: string, request: Request) {
  const db = getDb(env);
  await requireFlag("rosterManagement", env, db);
  const team = await db.query.teams.findFirst({ where: eq(teams.id, id) });
  if (!team) throw data("Team not found.", { status: 404 });
  const { ctx } = await requireAuthContext(request, env);
  // Owner, admin, or a commissioner of the team's competition may edit the roster.
  const teamCompetitionIds = team.competitionId ? [team.competitionId] : [];
  if (!canEditTeamRoster(ctx, { ownerId: team.ownerId, competitionId: team.competitionId }, teamCompetitionIds)) {
    throw new Response("Forbidden", { status: 403 });
  }
  const roster = await db.select().from(players).where(eq(players.teamId, team.id));
  const def = getTeam(team.teamDefName);
  return { db, team, roster, def };
}

export async function loader({ params, request, context }: Route.LoaderArgs) {
  const { team, roster, def } = await load(context.cloudflare.env, params.id, request);
  const engine = def ? toEngineTeamDef(def) : null;
  const countByPos: Record<string, number> = {};
  for (const p of roster) countByPos[p.positionName] = (countByPos[p.positionName] ?? 0) + 1;

  const positions = (engine?.players ?? []).map((p) => {
    const check = canHire(
      engine!.players,
      countByPos,
      roster.length,
      team.treasury,
      p.name,
    );
    return {
      name: p.name,
      position: p.position,
      cost: p.cost,
      have: countByPos[p.name] ?? 0,
      max: p.qty_max,
      canHire: check.ok,
      why: check.error ?? "",
    };
  });

  return {
    id: team.id,
    name: team.displayName,
    treasury: team.treasury,
    rerolls: team.rerolls,
    maxRerolls: MAX_REROLLS,
    rerollCost: rerollPurchaseCost(def?.reroll_cost ?? 0),
    apothecaryAllowed: def?.apothecary ?? false,
    apothecary: team.apothecary,
    assistantCoaches: team.assistantCoaches,
    cheerleaders: team.cheerleaders,
    staffCosts: STAFF_COSTS,
    positions,
    roster: roster.map((p) => ({ id: p.id, name: p.name ?? p.positionName, position: p.positionName })),
  };
}

export async function action({ params, request, context }: Route.ActionArgs) {
  const { db, team, roster, def } = await load(context.cloudflare.env, params.id, request);
  const engine = def ? toEngineTeamDef(def) : null;
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const back = redirect(`/teams/${team.id}/manage`);

  if (intent === "hire" && engine) {
    const positionName = String(form.get("positionName") ?? "");
    const countByPos: Record<string, number> = {};
    for (const p of roster) countByPos[p.positionName] = (countByPos[p.positionName] ?? 0) + 1;
    const check = canHire(engine.players, countByPos, roster.length, team.treasury, positionName);
    if (!check.ok) return { error: check.error };
    const pos = engine.players.find((p) => p.name === positionName || p.position === positionName)!;
    await db.batch([
      db.insert(players).values({ teamId: team.id, positionName: pos.name, baseCost: pos.cost }),
      db.update(teams).set({ treasury: team.treasury - pos.cost, updatedAt: new Date() }).where(eq(teams.id, team.id)),
    ]);
    return back;
  }

  if (intent === "fire") {
    const playerId = String(form.get("playerId") ?? "");
    if (!roster.some((p) => p.id === playerId)) return { error: "No such player." };
    await db.delete(players).where(eq(players.id, playerId)); // no refund
    return back;
  }

  if (intent === "buy-reroll") {
    const cost = rerollPurchaseCost(def?.reroll_cost ?? 0);
    if (team.rerolls >= MAX_REROLLS) return { error: `Max ${MAX_REROLLS} re-rolls.` };
    if (team.treasury < cost) return { error: "Not enough treasury." };
    await db.update(teams).set({ rerolls: team.rerolls + 1, treasury: team.treasury - cost, updatedAt: new Date() }).where(eq(teams.id, team.id));
    return back;
  }

  const staffBuy: Record<string, { col: "assistantCoaches" | "cheerleaders" | "apothecary"; cost: number }> = {
    "buy-coach": { col: "assistantCoaches", cost: STAFF_COSTS.assistantCoach },
    "buy-cheerleader": { col: "cheerleaders", cost: STAFF_COSTS.cheerleader },
    "buy-apothecary": { col: "apothecary", cost: STAFF_COSTS.apothecary },
  };
  const buy = staffBuy[intent];
  if (buy) {
    if (buy.col === "apothecary") {
      if (!def?.apothecary) return { error: "This team can't take an apothecary." };
      if (team.apothecary) return { error: "Already have an apothecary." };
      if (team.treasury < buy.cost) return { error: "Not enough treasury." };
      await db.update(teams).set({ apothecary: true, treasury: team.treasury - buy.cost, updatedAt: new Date() }).where(eq(teams.id, team.id));
      return back;
    }
    if (team.treasury < buy.cost) return { error: "Not enough treasury." };
    const current = buy.col === "assistantCoaches" ? team.assistantCoaches : team.cheerleaders;
    await db.update(teams).set({ [buy.col]: current + 1, treasury: team.treasury - buy.cost, updatedAt: new Date() }).where(eq(teams.id, team.id));
    return back;
  }

  return { error: "Unknown action." };
}

function gp(n: number) {
  return `${n.toLocaleString()} gp`;
}

export default function TeamManage({ loaderData, actionData }: Route.ComponentProps) {
  const d = loaderData;
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Link to={`/teams/${d.id}`} className="text-sm text-muted hover:text-gold">← {d.name}</Link>
      <h1 className="text-2xl font-bold text-blood-bright">Manage {d.name}</h1>
      <p className="text-sm text-muted">Treasury: <strong className="text-gold">{gp(d.treasury)}</strong></p>
      {actionData?.error && <p className="rounded border border-blood/50 bg-blood/10 px-3 py-2 text-sm text-blood-bright">{actionData.error}</p>}

      <section>
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">Hire players</h2>
        <div className="space-y-1 text-sm">
          {d.positions.map((p) => (
            <div key={p.name} className="flex items-center justify-between gap-2">
              <span>{p.position} <span className="text-muted">({p.name})</span> — {gp(p.cost)} · {p.have}/{p.max}</span>
              <Form method="post">
                <input type="hidden" name="intent" value="hire" />
                <input type="hidden" name="positionName" value={p.name} />
                <button disabled={!p.canHire} title={p.why} className="rounded border border-line px-2 py-0.5 text-xs hover:border-gold disabled:opacity-40">Hire</button>
              </Form>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">Current roster (fire = no refund)</h2>
        <ul className="space-y-1 text-sm">
          {d.roster.map((p) => (
            <li key={p.id} className="flex items-center justify-between">
              <span>{p.name} <span className="text-muted">({p.position})</span></span>
              <Form method="post"><input type="hidden" name="intent" value="fire" /><input type="hidden" name="playerId" value={p.id} />
                <button className="text-xs text-muted hover:text-blood-bright">fire</button>
              </Form>
            </li>
          ))}
        </ul>
      </section>

      <section className="flex flex-wrap gap-2 text-sm">
        <Form method="post"><input type="hidden" name="intent" value="buy-reroll" />
          <button className="rounded border border-line px-3 py-1 hover:border-gold hover:text-gold">
            Buy re-roll ({gp(d.rerollCost)}) · {d.rerolls}/{d.maxRerolls}
          </button>
        </Form>
        <Form method="post"><input type="hidden" name="intent" value="buy-coach" />
          <button className="rounded border border-line px-3 py-1 hover:border-gold hover:text-gold">Assistant coach ({gp(d.staffCosts.assistantCoach)}) · {d.assistantCoaches}</button>
        </Form>
        <Form method="post"><input type="hidden" name="intent" value="buy-cheerleader" />
          <button className="rounded border border-line px-3 py-1 hover:border-gold hover:text-gold">Cheerleader ({gp(d.staffCosts.cheerleader)}) · {d.cheerleaders}</button>
        </Form>
        {d.apothecaryAllowed && !d.apothecary && (
          <Form method="post"><input type="hidden" name="intent" value="buy-apothecary" />
            <button className="rounded border border-line px-3 py-1 hover:border-gold hover:text-gold">Apothecary ({gp(d.staffCosts.apothecary)})</button>
          </Form>
        )}
      </section>
    </div>
  );
}
