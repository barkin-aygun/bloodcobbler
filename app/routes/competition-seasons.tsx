import { Form, Link, data, redirect } from "react-router";
import { and, eq, ne } from "drizzle-orm";

import type { Route } from "./+types/competition-seasons";
import { canManageCompetition } from "~/lib/authz/authz.ts";
import { getOptionalAuthContext, requireAuthContext } from "~/lib/authz/guards.server.ts";
import { getDb } from "~/lib/db/index.ts";
import { competitions } from "~/lib/db/schema.ts";
import { seasons } from "~/lib/db/schema/features.ts";
import { requireFlag } from "~/lib/flags.server.ts";

export function meta(_: Route.MetaArgs) {
  return [{ title: "Seasons — Bloodcobbler" }];
}

export async function loader({ params, request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  await requireFlag("seasons", env, db);
  const comp = await db.query.competitions.findFirst({ where: eq(competitions.id, params.id) });
  if (!comp) throw data("Competition not found.", { status: 404 });
  const auth = await getOptionalAuthContext(request, env);
  const canManage = auth ? canManageCompetition(auth.ctx, comp.id) : false;
  const rows = await db.select().from(seasons).where(eq(seasons.competitionId, comp.id));
  return {
    id: comp.id,
    name: comp.name,
    canManage,
    seasons: rows.sort((a, b) => a.sortOrder - b.sortOrder).map((s) => ({ id: s.id, name: s.name, isCurrent: s.isCurrent })),
  };
}

export async function action({ params, request, context }: Route.ActionArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  await requireFlag("seasons", env, db);
  const { ctx } = await requireAuthContext(request, env);
  if (!canManageCompetition(ctx, params.id)) throw new Response("Forbidden", { status: 403 });
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const back = redirect(`/competitions/${params.id}/seasons`);

  if (intent === "create") {
    const name = String(form.get("name") ?? "").trim();
    if (!name) return { error: "Name the season." };
    const existing = await db.select({ id: seasons.id }).from(seasons).where(eq(seasons.competitionId, params.id));
    const first = existing.length === 0;
    await db.insert(seasons).values({ competitionId: params.id, name, sortOrder: existing.length, isCurrent: first });
    return back;
  }
  if (intent === "set-current") {
    const id = String(form.get("id") ?? "");
    await db.batch([
      db.update(seasons).set({ isCurrent: false }).where(and(eq(seasons.competitionId, params.id), ne(seasons.id, id))),
      db.update(seasons).set({ isCurrent: true }).where(eq(seasons.id, id)),
    ]);
    return back;
  }
  if (intent === "delete") {
    await db.delete(seasons).where(eq(seasons.id, String(form.get("id") ?? "")));
    return back;
  }
  return { error: "Unknown action." };
}

export default function CompetitionSeasons({ loaderData, actionData }: Route.ComponentProps) {
  const d = loaderData;
  return (
    <div className="mx-auto max-w-xl space-y-6">
      <Link to={`/competitions/${d.id}`} className="text-sm text-muted hover:text-gold">← {d.name}</Link>
      <h1 className="text-2xl font-bold text-blood-bright">Seasons</h1>
      {actionData?.error && <p className="text-sm text-blood-bright">{actionData.error}</p>}

      <ul className="space-y-1 text-sm">
        {d.seasons.length === 0 && <li className="text-muted">No seasons yet.</li>}
        {d.seasons.map((s) => (
          <li key={s.id} className="flex items-center justify-between rounded border border-line bg-surface px-3 py-2">
            <span>{s.name} {s.isCurrent && <span className="text-gold">(current)</span>}</span>
            {d.canManage && (
              <span className="flex gap-2">
                {!s.isCurrent && (
                  <Form method="post"><input type="hidden" name="intent" value="set-current" /><input type="hidden" name="id" value={s.id} /><button className="text-xs text-muted hover:text-gold">make current</button></Form>
                )}
                <Form method="post"><input type="hidden" name="intent" value="delete" /><input type="hidden" name="id" value={s.id} /><button className="text-xs text-muted hover:text-blood-bright">delete</button></Form>
              </span>
            )}
          </li>
        ))}
      </ul>

      {d.canManage && (
        <Form method="post" className="flex items-center gap-2 text-sm">
          <input type="hidden" name="intent" value="create" />
          <input name="name" placeholder="e.g. Season 1 / Autumn 2026" className="rounded border border-line bg-surface px-2 py-1" />
          <button className="rounded border border-line px-3 py-1 hover:border-gold hover:text-gold">Add season</button>
        </Form>
      )}
    </div>
  );
}
