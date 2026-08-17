/**
 * League settings — the commissioner's control over their own league.
 *
 * The style (11s or Sevens) lives here rather than being inferred from the
 * subdomain, because a community may name its addresses anything it likes:
 * `co-sevens` reads as Sevens to us but the next community's Sevens league
 * might be called something else entirely. The name is an address; the style is
 * a fact about the rules, and only a commissioner states it.
 *
 * Changing the style is deliberately restricted once teams exist. A league's
 * teams were drafted against its budget and roster limits, so flipping the
 * style underneath them would leave every squad illegal at a stroke.
 */
import { Form, redirect } from "react-router";

import type { Route } from "./+types/league-settings";
import { getDb } from "~/lib/db/index.ts";
import { competitions, teams } from "~/lib/db/schema.ts";
import { eq } from "drizzle-orm";
import { requireAuthContext } from "~/lib/authz/guards.server.ts";
import { canManageCompetition } from "~/lib/authz/authz.ts";
import { resolveLeague } from "~/lib/eternal.server.ts";
import { RULESETS, TEAM_STYLES, toTeamStyle } from "~/lib/rules/index.ts";

export function meta(_: Route.MetaArgs) {
  return [{ title: "League settings — Bloodcobbler" }];
}

async function load(request: Request, env: Env) {
  const db = getDb(env);
  const league = await resolveLeague(db, request);
  if (!league) throw redirect("/leagues");

  const { ctx } = await requireAuthContext(request, env);
  if (!canManageCompetition(ctx, league.id)) {
    throw new Response("Forbidden", { status: 403 });
  }
  return { db, league };
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const { db, league } = await load(request, context.cloudflare.env);
  const teamRows = await db
    .select({ id: teams.id })
    .from(teams)
    .where(eq(teams.competitionId, league.id));

  return {
    name: league.name,
    hostname: league.hostname,
    style: league.style,
    teamCount: teamRows.length,
  };
}

export async function action({ request, context }: Route.ActionArgs) {
  const { db, league } = await load(request, context.cloudflare.env);
  const form = await request.formData();

  const name = String(form.get("name") ?? "").trim();
  if (!name) return { error: "A league needs a name." };

  const style = toTeamStyle(form.get("style"));
  if (style !== league.style) {
    const [existing] = await db
      .select({ id: teams.id })
      .from(teams)
      .where(eq(teams.competitionId, league.id))
      .limit(1);
    if (existing) {
      return {
        error:
          "This league already has teams, drafted against its current rules. " +
          "Changing the game now would make every one of them illegal — start a " +
          "second league instead.",
      };
    }
  }

  await db
    .update(competitions)
    .set({ name, style, updatedAt: new Date() })
    .where(eq(competitions.id, league.id));

  return { ok: true };
}

export default function LeagueSettings({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const { name, hostname, style, teamCount } = loaderData;
  const locked = teamCount > 0;

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-blood-bright">League settings</h1>
        <p className="mt-1 text-sm text-muted">
          {hostname ? (
            <>
              Served at <span className="text-parchment">{hostname}</span>.{" "}
            </>
          ) : null}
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
              The game is fixed once a league has teams: they were drafted
              against these rules, so changing it would make every squad
              illegal. Create a second league for the other game.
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

        <button className="rounded bg-blood px-4 py-2 font-medium text-parchment hover:bg-blood-bright">
          Save settings
        </button>
      </Form>
    </div>
  );
}
