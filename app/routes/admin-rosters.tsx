import { Form, Link, redirect } from "react-router";
import { eq } from "drizzle-orm";

import type { Route } from "./+types/admin-rosters";
import { requireAdmin } from "~/lib/authz/guards.server.ts";
import { ConfirmButton } from "~/components/confirm-button.tsx";
import { getDb } from "~/lib/db/index.ts";
import { customPositions, customRosters } from "~/lib/db/schema/features.ts";
import { requireFlag } from "~/lib/flags.server.ts";

export function meta(_: Route.MetaArgs) {
  return [{ title: "Roster CMS — Bloodcobbler" }];
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  await requireFlag("rosterCms", env, db);
  await requireAdmin(request, env);

  const rosters = await db.select().from(customRosters);
  const positions = await db.select().from(customPositions);
  return {
    rosters: rosters.map((r) => ({
      ...r,
      positions: positions.filter((p) => p.rosterId === r.id),
    })),
  };
}

export async function action({ request, context }: Route.ActionArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  await requireFlag("rosterCms", env, db);
  await requireAdmin(request, env);

  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const back = redirect("/admin/rosters");
  const num = (k: string, d = 0) => Number(form.get(k) ?? d) || d;

  if (intent === "create-roster") {
    const name = String(form.get("name") ?? "").trim();
    if (!name) return { error: "Name the roster." };
    await db.insert(customRosters).values({ name, rerollCost: num("rerollCost", 60000), apothecary: form.get("apothecary") === "on" });
    return back;
  }
  if (intent === "delete-roster") {
    await db.delete(customRosters).where(eq(customRosters.id, String(form.get("id") ?? "")));
    return back;
  }
  if (intent === "add-position") {
    const rosterId = String(form.get("rosterId") ?? "");
    const position = String(form.get("position") ?? "").trim();
    if (!position) return { error: "Name the position." };
    // Normalise skill-category codes to G/A/S/P/M/D.
    const codes = (v: unknown) =>
      String(v ?? "").toUpperCase().split(/[\s,]+/).filter((c) => "GASPMD".includes(c)).join(",");
    await db.insert(customPositions).values({
      rosterId,
      position,
      cost: num("cost", 0),
      qtyMax: num("qtyMax", 1),
      ma: String(form.get("ma") ?? "6"),
      st: String(form.get("st") ?? "3"),
      ag: String(form.get("ag") ?? "3+"),
      pa: String(form.get("pa") ?? "") || null,
      av: String(form.get("av") ?? "8+"),
      skills: String(form.get("skills") ?? ""),
      primary: codes(form.get("primary")),
      secondary: codes(form.get("secondary")),
    });
    return back;
  }
  if (intent === "delete-position") {
    await db.delete(customPositions).where(eq(customPositions.id, String(form.get("id") ?? "")));
    return back;
  }
  return { error: "Unknown action." };
}

export default function AdminRosters({ loaderData, actionData }: Route.ComponentProps) {
  const d = loaderData;
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Link to="/" className="text-sm text-muted hover:text-gold">← Home</Link>
      <h1 className="text-2xl font-bold text-blood-bright">Roster CMS (admin)</h1>
      {actionData?.error && <p className="text-sm text-blood-bright">{actionData.error}</p>}

      {d.rosters.map((r) => (
        <section key={r.id} className="rounded-lg border border-line bg-surface p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-parchment">{r.name} <span className="text-muted">(RR {r.rerollCost.toLocaleString()}{r.apothecary ? ", apo" : ""})</span></h2>
            <Form method="post"><input type="hidden" name="intent" value="delete-roster" /><input type="hidden" name="id" value={r.id} />
              <ConfirmButton
                label="delete roster"
                tone="danger"
                className="text-xs text-muted hover:text-blood-bright"
                title={`Delete the ${r.name} roster?`}
                body="Its positions go with it, and any team already built from this roster loses the definition behind its players. This cannot be undone."
                confirmLabel="Delete roster"
              />
            </Form>
          </div>
          <table className="mt-2 w-full text-xs">
            <thead className="text-left text-muted"><tr><th>Position</th><th>Cost</th><th>Max</th><th>MA/ST/AG/PA/AV</th><th>Skills</th><th>Prim</th><th>Sec</th><th></th></tr></thead>
            <tbody>
              {r.positions.map((p) => (
                <tr key={p.id} className="border-t border-line">
                  <td>{p.position}</td><td>{p.cost.toLocaleString()}</td><td>{p.qtyMax}</td>
                  <td>{p.ma}/{p.st}/{p.ag}/{p.pa ?? "–"}/{p.av}</td>
                  <td className="text-muted">{p.skills}</td>
                  <td className="text-muted">{p.primary}</td>
                  <td className="text-muted">{p.secondary}</td>
                  <td><Form method="post"><input type="hidden" name="intent" value="delete-position" /><input type="hidden" name="id" value={p.id} /><ConfirmButton
                    label="×"
                    tone="danger"
                    className="text-muted hover:text-blood-bright"
                    title={`Delete the ${p.position} position?`}
                    body="Removing a position from a custom roster cannot be undone."
                    confirmLabel="Delete position"
                  /></Form></td>
                </tr>
              ))}
            </tbody>
          </table>
          <Form method="post" className="mt-2 flex flex-wrap items-center gap-1 text-xs">
            <input type="hidden" name="intent" value="add-position" />
            <input type="hidden" name="rosterId" value={r.id} />
            <input name="position" placeholder="Position" className="rounded border border-line bg-pitch px-1 py-0.5" />
            <input name="cost" placeholder="cost" type="number" className="w-16 rounded border border-line bg-pitch px-1 py-0.5" />
            <input name="qtyMax" placeholder="max" type="number" defaultValue={1} className="w-12 rounded border border-line bg-pitch px-1 py-0.5" />
            <input name="ma" placeholder="MA" defaultValue="6" className="w-10 rounded border border-line bg-pitch px-1 py-0.5" />
            <input name="st" placeholder="ST" defaultValue="3" className="w-10 rounded border border-line bg-pitch px-1 py-0.5" />
            <input name="ag" placeholder="AG" defaultValue="3+" className="w-12 rounded border border-line bg-pitch px-1 py-0.5" />
            <input name="pa" placeholder="PA" className="w-12 rounded border border-line bg-pitch px-1 py-0.5" />
            <input name="av" placeholder="AV" defaultValue="8+" className="w-12 rounded border border-line bg-pitch px-1 py-0.5" />
            <input name="skills" placeholder="skills, comma" className="flex-1 rounded border border-line bg-pitch px-1 py-0.5" />
            <input name="primary" placeholder="prim G,S" className="w-20 rounded border border-line bg-pitch px-1 py-0.5" />
            <input name="secondary" placeholder="sec A,M" className="w-20 rounded border border-line bg-pitch px-1 py-0.5" />
            <button className="rounded border border-line px-2 py-0.5 hover:border-gold hover:text-gold">Add</button>
          </Form>
        </section>
      ))}

      <Form method="post" className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface p-4 text-sm">
        <input type="hidden" name="intent" value="create-roster" />
        <input name="name" placeholder="New roster name" className="rounded border border-line bg-pitch px-2 py-1" />
        <input name="rerollCost" type="number" defaultValue={60000} className="w-24 rounded border border-line bg-pitch px-2 py-1" />
        <label className="text-muted"><input type="checkbox" name="apothecary" defaultChecked /> apo</label>
        <button className="rounded border border-line px-3 py-1 hover:border-gold hover:text-gold">Create roster</button>
      </Form>
    </div>
  );
}
