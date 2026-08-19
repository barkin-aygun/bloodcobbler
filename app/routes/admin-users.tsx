/**
 * Coaches — the admin's view of who may run how many leagues.
 *
 * Anyone signed in may start a league (see app/lib/leagues.ts), so the only
 * lever an admin needs is the per-user allowance: raise it for the community
 * organiser who genuinely runs four, drop it to zero for someone squatting
 * addresses. It is deliberately NOT a role — running several leagues is not the
 * same power as editing everybody else's, which is what `admin` grants.
 *
 * Leagues already created are shown because the number is only meaningful next
 * to them: lowering the limit below what a coach has does not take a league
 * away, it just stops the next one.
 */
import { Form } from "react-router";
import { eq } from "drizzle-orm";

import type { Route } from "./+types/admin-users";
import { requireAdmin } from "~/lib/authz/guards.server.ts";
import { getDb } from "~/lib/db/index.ts";
import { competitions, users } from "~/lib/db/schema.ts";
import { DEFAULT_LEAGUE_LIMIT } from "~/lib/leagues.ts";
import { leaguePath } from "~/lib/league-url.ts";

export function meta(_: Route.MetaArgs) {
  return [{ title: "Coaches — BB Leagues" }];
}

/** Ceiling on the allowance an admin can type. A guard against a slipped key. */
const MAX_LEAGUE_LIMIT = 50;

export async function loader({ request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  await requireAdmin(request, env);
  const db = getDb(env);

  const [coaches, leagues] = await Promise.all([
    db
      .select({
        id: users.id,
        handle: users.handle,
        email: users.email,
        role: users.role,
        leagueLimit: users.leagueLimit,
      })
      .from(users)
      .orderBy(users.handle),
    db
      .select({ name: competitions.name, slug: competitions.slug, ownerId: competitions.ownerId })
      .from(competitions)
      .where(eq(competitions.type, "eternal")),
  ]);

  const owned = new Map<string, { name: string; slug: string }[]>();
  for (const l of leagues) {
    const list = owned.get(l.ownerId);
    if (list) list.push(l);
    else owned.set(l.ownerId, [l]);
  }

  return {
    defaultLimit: DEFAULT_LEAGUE_LIMIT,
    coaches: coaches.map((c) => ({ ...c, leagues: owned.get(c.id) ?? [] })),
  };
}

export async function action({ request, context }: Route.ActionArgs) {
  const env = context.cloudflare.env;
  await requireAdmin(request, env);
  const db = getDb(env);

  const form = await request.formData();
  const userId = String(form.get("userId") ?? "");
  const raw = Number(form.get("leagueLimit"));
  if (!Number.isFinite(raw) || raw < 0 || raw > MAX_LEAGUE_LIMIT) {
    return { error: `A limit is a whole number from 0 to ${MAX_LEAGUE_LIMIT}.` };
  }

  const target = await db.query.users.findFirst({ where: eq(users.id, userId) });
  if (!target) return { error: "No such coach." };

  await db
    .update(users)
    .set({ leagueLimit: Math.floor(raw), updatedAt: new Date() })
    .where(eq(users.id, userId));
  return { ok: `${target.handle} may now run ${Math.floor(raw)}.` };
}

export default function AdminUsers({ loaderData, actionData }: Route.ComponentProps) {
  const { coaches, defaultLimit } = loaderData;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-blood-bright">Coaches</h1>
        <p className="mt-1 text-sm text-muted">
          How many leagues each coach may create. {defaultLimit} by default;
          admins are uncapped.
        </p>
      </div>

      {actionData?.error && (
        <p className="rounded border border-blood/50 bg-blood/10 p-3 text-sm text-blood-bright">
          {actionData.error}
        </p>
      )}
      {actionData?.ok && (
        <p className="rounded border border-emerald-700/50 bg-emerald-950/30 p-3 text-sm text-emerald-400">
          {actionData.ok}
        </p>
      )}

      <div className="overflow-hidden rounded-lg border border-line">
        <table className="w-full text-sm">
          <thead className="bg-surface text-left text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="px-3 py-2">Coach</th>
              <th className="px-3 py-2">Leagues created</th>
              <th className="px-3 py-2 text-right">May create</th>
            </tr>
          </thead>
          <tbody>
            {coaches.map((c) => (
              <tr key={c.id} className="border-t border-line align-top">
                <td className="px-3 py-2">
                  <div className="font-medium text-parchment">
                    {c.handle}
                    {c.role === "admin" && (
                      <span className="ml-2 rounded border border-line px-1.5 py-0.5 text-[10px] uppercase text-gold">
                        admin
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-muted">{c.email}</div>
                </td>
                <td className="px-3 py-2 text-muted">
                  {c.leagues.length === 0 ? (
                    "—"
                  ) : (
                    <ul>
                      {c.leagues.map((l) => (
                        <li key={l.slug}>
                          <a href={leaguePath(l.slug)} className="hover:text-gold">
                            {l.name}
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                </td>
                <td className="px-3 py-2">
                  {c.role === "admin" ? (
                    <div className="text-right text-muted">no limit</div>
                  ) : (
                    <Form method="post" className="flex items-center justify-end gap-2">
                      <input type="hidden" name="userId" value={c.id} />
                      <input
                        type="number"
                        name="leagueLimit"
                        min={0}
                        max={50}
                        step={1}
                        defaultValue={c.leagueLimit}
                        aria-label={`Leagues ${c.handle} may create`}
                        className="w-16 rounded border border-line bg-surface px-2 py-1 text-right"
                      />
                      <button className="rounded border border-line px-2 py-1 text-xs hover:border-gold hover:text-gold">
                        Save
                      </button>
                    </Form>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
