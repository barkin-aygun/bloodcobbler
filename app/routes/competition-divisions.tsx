import { Form, Link, data, redirect } from "react-router";
import { eq } from "drizzle-orm";

import type { Route } from "./+types/competition-divisions";
import { canManageCompetition } from "~/lib/authz/authz.ts";
import { getOptionalAuthContext, requireAuthContext } from "~/lib/authz/guards.server.ts";
import { getDb } from "~/lib/db/index.ts";
import { competitions, teams } from "~/lib/db/schema.ts";
import { divisions, seasons } from "~/lib/db/schema/features.ts";
import { requireFlag } from "~/lib/flags.server.ts";
import { isEnabled } from "~/lib/flags.ts";
import { flagOverrides } from "~/lib/flags.server.ts";
import { groupByDivision } from "~/lib/divisions.ts";
import { and } from "drizzle-orm";

/** Resolve the selected/current season id when the seasons feature is on. */
async function resolveSeason(
  db: ReturnType<typeof getDb>,
  env: Env,
  competitionId: string,
  request: Request,
): Promise<{ on: boolean; list: { id: string; name: string; isCurrent: boolean }[]; selected: string | null }> {
  const on = isEnabled("seasons", env as unknown as Record<string, unknown>, await flagOverrides(db));
  if (!on) return { on: false, list: [], selected: null };
  const rows = await db.select().from(seasons).where(eq(seasons.competitionId, competitionId));
  const list = rows.sort((a, b) => a.sortOrder - b.sortOrder).map((s) => ({ id: s.id, name: s.name, isCurrent: s.isCurrent }));
  const param = new URL(request.url).searchParams.get("season");
  const selected = param || rows.find((s) => s.isCurrent)?.id || null;
  return { on: true, list, selected };
}

export function meta(_: Route.MetaArgs) {
  return [{ title: "Divisions — Bloodcobbler" }];
}

export async function loader({ params, request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  await requireFlag("divisions", env, db);

  const comp = await db.query.competitions.findFirst({ where: eq(competitions.id, params.id) });
  if (!comp) throw data("Competition not found.", { status: 404 });
  const auth = await getOptionalAuthContext(request, env);
  const canManage = auth ? canManageCompetition(auth.ctx, comp.id) : false;

  const season = await resolveSeason(db, env, comp.id, request);
  const allDivs = await db.select().from(divisions).where(eq(divisions.competitionId, comp.id));
  // Scope divisions to the selected season when the seasons feature is on.
  const divs = season.on && season.selected ? allDivs.filter((d) => d.seasonId === season.selected) : allDivs;
  const teamRows = await db
    .select({ id: teams.id, name: teams.displayName, divisionId: teams.divisionId })
    .from(teams)
    .where(eq(teams.competitionId, comp.id));

  const groups = groupByDivision(
    teamRows,
    divs.map((d) => ({ id: d.id, name: d.name, sortOrder: d.sortOrder })),
  );

  return {
    id: comp.id,
    name: comp.name,
    canManage,
    divisions: divs.map((d) => ({ id: d.id, name: d.name })),
    groups: groups.map((g) => ({ name: g.division?.name ?? "Unassigned", teams: g.teams })),
    teams: teamRows,
    seasonsOn: season.on,
    seasons: season.list,
    selectedSeasonId: season.selected,
  };
}

export async function action({ params, request, context }: Route.ActionArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  await requireFlag("divisions", env, db);
  const { ctx } = await requireAuthContext(request, env);
  if (!canManageCompetition(ctx, params.id)) throw new Response("Forbidden", { status: 403 });

  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const back = redirect(`/competitions/${params.id}/divisions`);

  if (intent === "create") {
    const name = String(form.get("name") ?? "").trim();
    if (!name) return { error: "Name the division." };
    const count = (await db.select({ id: divisions.id }).from(divisions).where(eq(divisions.competitionId, params.id))).length;
    // New divisions attach to the current season (seasons feature).
    const seasonsOn = isEnabled("seasons", env as unknown as Record<string, unknown>, await flagOverrides(db));
    const seasonId = seasonsOn
      ? (await db.query.seasons.findFirst({ where: and(eq(seasons.competitionId, params.id), eq(seasons.isCurrent, true)) }))?.id ?? null
      : null;
    await db.insert(divisions).values({ competitionId: params.id, name, sortOrder: count, seasonId });
    return back;
  }
  if (intent === "delete") {
    const id = String(form.get("id") ?? "");
    // Unassign any teams first (soft reference), then delete the division.
    await db.update(teams).set({ divisionId: null }).where(eq(teams.divisionId, id));
    await db.delete(divisions).where(eq(divisions.id, id));
    return back;
  }
  if (intent === "assign") {
    const teamId = String(form.get("teamId") ?? "");
    const divisionId = String(form.get("divisionId") ?? "");
    await db.update(teams).set({ divisionId: divisionId || null }).where(eq(teams.id, teamId));
    return back;
  }
  return { error: "Unknown action." };
}

export default function CompetitionDivisions({ loaderData }: Route.ComponentProps) {
  const d = loaderData;
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Link to={`/competitions/${d.id}`} className="text-sm text-muted hover:text-gold">← {d.name}</Link>
      <h1 className="text-2xl font-bold text-blood-bright">Divisions</h1>

      {d.seasonsOn && d.seasons.length > 0 && (
        <Form method="get" className="flex items-center gap-2 text-xs">
          <label className="text-muted">Season</label>
          <select name="season" defaultValue={d.selectedSeasonId ?? ""} className="rounded border border-line bg-surface px-2 py-1">
            {d.seasons.map((s) => (
              <option key={s.id} value={s.id}>{s.name}{s.isCurrent ? " (current)" : ""}</option>
            ))}
          </select>
          <button className="rounded border border-line px-2 py-1 hover:border-gold hover:text-gold">View</button>
        </Form>
      )}

      {d.groups.map((g) => (
        <section key={g.name} className="rounded-lg border border-line bg-surface p-4">
          <h2 className="text-sm font-semibold text-parchment">{g.name}</h2>
          <ul className="mt-2 space-y-1 text-sm">
            {g.teams.length === 0 && <li className="text-muted">No teams.</li>}
            {g.teams.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-2">
                <span>{t.name}</span>
                {d.canManage && (
                  <Form method="post" className="flex items-center gap-1">
                    <input type="hidden" name="intent" value="assign" />
                    <input type="hidden" name="teamId" value={t.id} />
                    <select name="divisionId" defaultValue={t.divisionId ?? ""} className="rounded border border-line bg-pitch px-1 py-0.5 text-xs">
                      <option value="">Unassigned</option>
                      {d.divisions.map((dv) => (
                        <option key={dv.id} value={dv.id}>{dv.name}</option>
                      ))}
                    </select>
                    <button className="text-xs text-muted hover:text-gold">set</button>
                  </Form>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}

      {d.canManage && (
        <div className="space-y-3">
          <Form method="post" className="flex items-center gap-2">
            <input type="hidden" name="intent" value="create" />
            <input name="name" placeholder="New division name" className="rounded border border-line bg-surface px-2 py-1 text-sm" />
            <button className="rounded border border-line px-3 py-1 text-sm hover:border-gold hover:text-gold">Add division</button>
          </Form>
          {d.divisions.length > 0 && (
            <div className="flex flex-wrap gap-2 text-sm">
              {d.divisions.map((dv) => (
                <Form key={dv.id} method="post">
                  <input type="hidden" name="intent" value="delete" />
                  <input type="hidden" name="id" value={dv.id} />
                  <button className="rounded border border-line px-2 py-0.5 text-xs text-muted hover:text-blood-bright">Delete “{dv.name}”</button>
                </Form>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
