import { Form, Link, data, redirect } from "react-router";
import { eq } from "drizzle-orm";

import type { Route } from "./+types/competition-schedule";
import { canManageCompetition } from "~/lib/authz/authz.ts";
import { requireAuthContext } from "~/lib/authz/guards.server.ts";
import { getDb } from "~/lib/db/index.ts";
import { competitions, matches, teams } from "~/lib/db/schema.ts";
import { requireFlag } from "~/lib/flags.server.ts";
import { scheduleByRound } from "~/lib/schedule-editor.ts";

export function meta(_: Route.MetaArgs) {
  return [{ title: "Schedule — Bloodcobbler" }];
}

export async function loader({ params, request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  await requireFlag("scheduleEditor", env, db);
  const { ctx } = await requireAuthContext(request, env);
  if (!canManageCompetition(ctx, params.id)) throw new Response("Forbidden", { status: 403 });

  const comp = await db.query.competitions.findFirst({ where: eq(competitions.id, params.id) });
  if (!comp) throw data("Competition not found.", { status: 404 });

  const teamRows = await db
    .select({ id: teams.id, name: teams.displayName })
    .from(teams)
    .where(eq(teams.competitionId, comp.id));
  const nameById = new Map(teamRows.map((t) => [t.id, t.name]));
  const matchRows = await db
    .select({ id: matches.id, homeTeamId: matches.homeTeamId, awayTeamId: matches.awayTeamId, round: matches.round, state: matches.state })
    .from(matches)
    .where(eq(matches.competitionId, comp.id));

  const groups = scheduleByRound(matchRows, teamRows.map((t) => t.id));

  return {
    id: comp.id,
    name: comp.name,
    teams: teamRows,
    rounds: groups.map((g) => ({
      round: g.round,
      fixtures: g.fixtures.map((f) => ({
        id: f.id,
        home: nameById.get(f.homeTeamId) ?? f.homeTeamId,
        away: nameById.get(f.awayTeamId) ?? f.awayTeamId,
        round: f.round,
        state: f.state,
        editable: f.state !== "committed",
      })),
      byes: g.byeTeamIds.map((id) => nameById.get(id) ?? id),
    })),
  };
}

export async function action({ params, request, context }: Route.ActionArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  await requireFlag("scheduleEditor", env, db);
  const { ctx } = await requireAuthContext(request, env);
  if (!canManageCompetition(ctx, params.id)) throw new Response("Forbidden", { status: 403 });

  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const back = redirect(`/competitions/${params.id}/schedule`);

  if (intent === "move") {
    const id = String(form.get("id") ?? "");
    const round = Number(form.get("round") ?? 0) || null;
    const m = await db.query.matches.findFirst({ where: eq(matches.id, id) });
    if (m && m.state !== "committed") {
      await db.update(matches).set({ round, updatedAt: new Date() }).where(eq(matches.id, id));
    }
    return back;
  }
  if (intent === "delete") {
    const id = String(form.get("id") ?? "");
    const m = await db.query.matches.findFirst({ where: eq(matches.id, id) });
    if (m && m.state !== "committed") await db.delete(matches).where(eq(matches.id, id));
    return back;
  }
  if (intent === "add") {
    const home = String(form.get("homeTeamId") ?? "");
    const away = String(form.get("awayTeamId") ?? "");
    const round = Number(form.get("round") ?? 0) || null;
    if (!home || !away || home === away) return { error: "Pick two different teams." };
    await db.insert(matches).values({ competitionId: params.id, homeTeamId: home, awayTeamId: away, round, state: "scheduled" });
    return back;
  }
  return { error: "Unknown action." };
}

export default function CompetitionSchedule({ loaderData, actionData }: Route.ComponentProps) {
  const d = loaderData;
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Link to={`/competitions/${d.id}`} className="text-sm text-muted hover:text-gold">← {d.name}</Link>
      <h1 className="text-2xl font-bold text-blood-bright">Schedule</h1>
      {actionData?.error && <p className="text-sm text-blood-bright">{actionData.error}</p>}

      {d.rounds.map((r) => (
        <section key={String(r.round)} className="rounded-lg border border-line bg-surface p-4">
          <h2 className="text-sm font-semibold text-parchment">{r.round === null ? "Unscheduled" : `Round ${r.round}`}</h2>
          <ul className="mt-2 space-y-1 text-sm">
            {r.fixtures.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center justify-between gap-2">
                <Link to={`/matches/${f.id}`} className="hover:text-gold">{f.home} vs {f.away} <span className="text-muted">({f.state})</span></Link>
                {f.editable && (
                  <span className="flex items-center gap-1">
                    <Form method="post" className="flex items-center gap-1">
                      <input type="hidden" name="intent" value="move" />
                      <input type="hidden" name="id" value={f.id} />
                      <input type="number" name="round" defaultValue={f.round ?? ""} min={0} className="w-14 rounded border border-line bg-pitch px-1 py-0.5 text-xs" />
                      <button className="text-xs text-muted hover:text-gold">move</button>
                    </Form>
                    <Form method="post">
                      <input type="hidden" name="intent" value="delete" />
                      <input type="hidden" name="id" value={f.id} />
                      <button className="text-xs text-muted hover:text-blood-bright">undo</button>
                    </Form>
                  </span>
                )}
              </li>
            ))}
          </ul>
          {r.byes.length > 0 && <p className="mt-2 text-xs text-muted">Byes: {r.byes.join(", ")}</p>}
        </section>
      ))}

      <section className="rounded-lg border border-line bg-surface p-4">
        <h2 className="mb-2 text-sm font-semibold text-parchment">Add / re-pair fixture</h2>
        <Form method="post" className="flex flex-wrap items-center gap-2 text-sm">
          <input type="hidden" name="intent" value="add" />
          <select name="homeTeamId" className="rounded border border-line bg-pitch px-2 py-1">
            {d.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <span className="text-muted">vs</span>
          <select name="awayTeamId" className="rounded border border-line bg-pitch px-2 py-1">
            {d.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <input type="number" name="round" placeholder="round" min={0} className="w-16 rounded border border-line bg-pitch px-1 py-1" />
          <button className="rounded border border-line px-3 py-1 hover:border-gold hover:text-gold">Add</button>
        </Form>
      </section>
    </div>
  );
}
