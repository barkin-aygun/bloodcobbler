/**
 * League settings — the commissioner's control over their own league.
 *
 * Two of the three fields here are addresses and one is a rule. The SLUG is the
 * league's address (`/league/<slug>`, and `<slug>.bb-league.com` as shorthand);
 * the NAME is what people call it. The STYLE (11s or Sevens) is neither, and is
 * never inferred from either of them: `co-sevens` reads as Sevens to us but the
 * next community's Sevens league might be called something else entirely. Only
 * a commissioner states the rules.
 *
 * Changing the style is deliberately restricted once teams exist. A league's
 * teams were drafted against its budget and roster limits, so flipping the
 * style underneath them would leave every squad illegal at a stroke.
 */
import { Form, redirect } from "react-router";

import type { Route } from "./+types/league-settings";
import { getDb } from "~/lib/db/index.ts";
import { competitions, teams } from "~/lib/db/schema.ts";
import { and, eq, ne } from "drizzle-orm";
import { requireAuthContext } from "~/lib/authz/guards.server.ts";
import { canManageCompetition } from "~/lib/authz/authz.ts";
import { leagueBySlug } from "~/lib/eternal.server.ts";
import { RULESETS, TEAM_STYLES, toTeamStyle } from "~/lib/rules/index.ts";
import { isValidSlug, leaguePath, slugify } from "~/lib/league-url.ts";

export function meta(_: Route.MetaArgs) {
  return [{ title: "League settings — BB Leagues" }];
}

async function load(slug: string | undefined, request: Request, env: Env) {
  const db = getDb(env);
  const league = await leagueBySlug(db, slug);
  if (!league) throw new Response("No such league", { status: 404 });

  const { ctx } = await requireAuthContext(request, env);
  if (!canManageCompetition(ctx, league.id)) {
    throw new Response("Forbidden", { status: 403 });
  }
  return { db, league };
}

export async function loader({ params, request, context }: Route.LoaderArgs) {
  const { db, league } = await load(params.slug, request, context.cloudflare.env);
  const teamRows = await db
    .select({ id: teams.id })
    .from(teams)
    .where(eq(teams.competitionId, league.id));

  return {
    name: league.name,
    slug: league.slug,
    style: league.style,
    teamCount: teamRows.length,
  };
}

export async function action({ params, request, context }: Route.ActionArgs) {
  const { db, league } = await load(params.slug, request, context.cloudflare.env);
  const form = await request.formData();

  const name = String(form.get("name") ?? "").trim();
  if (!name) return { error: "A league needs a name." };

  // The slug IS the address, so a bad one takes the league off the map. Accept
  // what the commissioner typed only if it survives slugify unchanged —
  // silently rewriting it would move their league without telling them.
  const raw = String(form.get("slug") ?? "").trim().toLowerCase();
  const slug = raw || league.slug;
  if (!isValidSlug(slug) || slugify(slug) !== slug) {
    return {
      error:
        "An address may use lowercase letters, numbers and hyphens only, and cannot start or end with a hyphen.",
    };
  }
  if (slug !== league.slug) {
    const [taken] = await db
      .select({ id: competitions.id })
      .from(competitions)
      .where(and(eq(competitions.slug, slug), ne(competitions.id, league.id)))
      .limit(1);
    if (taken) return { error: `Another league already answers at /league/${slug}.` };
  }

  const style = toTeamStyle(form.get("style"));
  if (style !== league.style) {
    const [existing] = await db
      .select({ id: teams.id })
      .from(teams)
      .where(eq(teams.competitionId, league.id))
      .limit(1);
    if (existing) {
      return {
        error: "This league already has teams. Start a second league instead.",
      };
    }
  }

  await db
    .update(competitions)
    .set({ name, slug, style, updatedAt: new Date() })
    .where(eq(competitions.id, league.id));

  // Moving the league moves this page too — the old URL no longer resolves.
  if (slug !== league.slug) throw redirect(leaguePath(slug, "settings"));
  return { ok: true };
}

export default function LeagueSettings({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const { name, slug, style, teamCount } = loaderData;
  const locked = teamCount > 0;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-blood-bright">League settings</h1>
        <p className="mt-1 text-sm text-muted">
          Served at <span className="text-parchment">{leaguePath(slug)}</span>.{" "}
          {teamCount} {teamCount === 1 ? "team" : "teams"}.
        </p>
      </div>

      <Form method="post" className="space-y-5">
        <label className="block text-sm">
          <span className="block text-muted">League name</span>
          <input
            name="name"
            defaultValue={name}
            className="mt-1 w-full max-w-sm rounded border border-line bg-surface px-3 py-2"
          />
        </label>

        <label className="block text-sm">
          <span className="block text-muted">Address</span>
          <span className="mt-1 flex max-w-sm items-center rounded border border-line bg-surface">
            <span className="pl-3 text-muted">/league/</span>
            <input
              name="slug"
              defaultValue={slug}
              pattern="[a-z0-9]+(-[a-z0-9]+)*"
              className="w-full bg-transparent py-2 pr-3 pl-0.5"
            />
          </span>
          <span className="mt-1 block text-xs text-muted">
            Also reachable at {slug}.bb-league.com. Changing it breaks existing
            links to this league.
          </span>
        </label>

        <fieldset className="space-y-2">
          <legend className="text-sm text-muted">Game</legend>
          {TEAM_STYLES.map((s) => {
            const ruleset = RULESETS[s];
            return (
              <label key={s} className="flex items-start gap-3 text-sm">
                <input
                  type="radio"
                  name="style"
                  value={s}
                  defaultChecked={s === style}
                  disabled={locked}
                  className="mt-1"
                />
                <span>
                  <span className="text-parchment">
                    {ruleset.label} — {ruleset.name}
                  </span>
                  <span className="block text-xs text-muted">
                    {ruleset.draftBudget.toLocaleString()} gp,{" "}
                    {ruleset.minPlayers}–{ruleset.maxPlayers} players,{" "}
                    {ruleset.fieldSize} on the pitch
                    {ruleset.progression === "spp"
                      ? ", players bank and spend SPP"
                      : ", no SPP — one random skill per game"}
                    .
                  </span>
                </span>
              </label>
            );
          })}
          {locked && (
            <p className="text-xs text-muted">
              Fixed once the league has teams — they were drafted against these
              rules.
            </p>
          )}
        </fieldset>

        {actionData?.error && (
          <p className="rounded border border-blood/50 bg-blood/10 p-3 text-sm text-blood-bright">
            {actionData.error}
          </p>
        )}
        {actionData?.ok && (
          <p className="rounded border border-emerald-700/50 bg-emerald-950/30 p-3 text-sm text-emerald-400">
            Saved.
          </p>
        )}

        <button className="rounded bg-blood px-4 py-2 font-medium text-paper hover:bg-blood-bright">
          Save settings
        </button>
      </Form>
    </div>
  );
}
