import { Form, Link, redirect } from "react-router";
import { eq } from "drizzle-orm";

import type { Route } from "./+types/admin-flags";
import { requireAdmin } from "~/lib/authz/guards.server.ts";
import { getDb } from "~/lib/db/index.ts";
import { featureFlags } from "~/lib/db/schema/features.ts";
import {
  FLAGS,
  FLAG_NAMES,
  flagEnvVar,
  isEnabled,
  type FlagName,
} from "~/lib/flags.ts";
import { flagOverrides } from "~/lib/flags.server.ts";

export function meta(_: Route.MetaArgs) {
  return [{ title: "Feature flags — Bloodcobbler" }];
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  await requireAdmin(request, env);
  const envRec = env as unknown as Record<string, unknown>;
  const overrides = await flagOverrides(db);

  const rows = FLAG_NAMES.map((name) => {
    const envVar = flagEnvVar(name);
    const envVal = envRec[envVar];
    const dbOverride = name in overrides ? (overrides[name] as boolean) : undefined;
    return {
      name,
      description: FLAGS[name].description,
      default: FLAGS[name].default,
      envVar,
      envSet: envVal === undefined ? null : String(envVal),
      dbOverride: dbOverride === undefined ? null : dbOverride,
      resolved: isEnabled(name, envRec, overrides),
    };
  });
  return { rows };
}

export async function action({ request, context }: Route.ActionArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  await requireAdmin(request, env);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const name = String(form.get("name") ?? "") as FlagName;
  if (!(name in FLAGS)) return { error: "Unknown flag." };

  if (intent === "set") {
    const enabled = String(form.get("value") ?? "") === "on";
    const existing = await db.query.featureFlags.findFirst({ where: eq(featureFlags.name, name) });
    if (existing) {
      await db.update(featureFlags).set({ enabled, updatedAt: new Date() }).where(eq(featureFlags.name, name));
    } else {
      await db.insert(featureFlags).values({ name, enabled });
    }
  } else if (intent === "clear") {
    await db.delete(featureFlags).where(eq(featureFlags.name, name));
  }
  return redirect("/admin/flags");
}

export default function AdminFlags({ loaderData }: Route.ComponentProps) {
  const d = loaderData;
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Link to="/" className="text-sm text-muted hover:text-gold">← Home</Link>
      <h1 className="text-2xl font-bold text-blood-bright">Feature flags (admin)</h1>
      <p className="text-sm text-muted">
        Resolution: DB override &gt; <code>FLAG_*</code> env var &gt; default. A DB
        override toggles a feature in-app without editing env.
      </p>
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-surface-2 text-left text-xs uppercase text-muted">
            <tr>
              <th className="px-3 py-2">Flag</th>
              <th className="px-3 py-2 text-center">Default</th>
              <th className="px-3 py-2 text-center">Env</th>
              <th className="px-3 py-2 text-center">DB</th>
              <th className="px-3 py-2 text-center">Now</th>
              <th className="px-3 py-2">Toggle</th>
            </tr>
          </thead>
          <tbody>
            {d.rows.map((r) => (
              <tr key={r.name} className="border-t border-line odd:bg-surface even:bg-pitch">
                <td className="px-3 py-2">
                  <div className="font-medium text-parchment">{r.name}</div>
                  <div className="text-xs text-muted">{r.description}</div>
                </td>
                <td className="px-3 py-2 text-center text-muted">{r.default ? "on" : "off"}</td>
                <td className="px-3 py-2 text-center text-muted">{r.envSet ?? "—"}</td>
                <td className="px-3 py-2 text-center text-muted">{r.dbOverride === null ? "—" : r.dbOverride ? "on" : "off"}</td>
                <td className={`px-3 py-2 text-center font-semibold ${r.resolved ? "text-emerald-400" : "text-muted"}`}>{r.resolved ? "ON" : "off"}</td>
                <td className="px-3 py-2">
                  <div className="flex gap-1">
                    <Form method="post"><input type="hidden" name="intent" value="set" /><input type="hidden" name="name" value={r.name} /><input type="hidden" name="value" value="on" /><button className="rounded border border-line px-2 py-0.5 text-xs hover:border-emerald-500">on</button></Form>
                    <Form method="post"><input type="hidden" name="intent" value="set" /><input type="hidden" name="name" value={r.name} /><input type="hidden" name="value" value="off" /><button className="rounded border border-line px-2 py-0.5 text-xs hover:border-blood-bright">off</button></Form>
                    <Form method="post"><input type="hidden" name="intent" value="clear" /><input type="hidden" name="name" value={r.name} /><button className="rounded border border-line px-2 py-0.5 text-xs text-muted hover:border-gold">clear</button></Form>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
