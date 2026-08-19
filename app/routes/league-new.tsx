/**
 * Start a league.
 *
 * A league is a database row — its address is a path segment, not a hostname
 * (see app/lib/league-url.ts) — so a coach can stand one up without anybody
 * touching Wrangler. What that opens up is the namespace, so creation is capped
 * per user rather than gated on a role: two leagues each, raised by an admin
 * from /admin/users for anyone who needs more (see app/lib/leagues.ts).
 *
 * Whoever creates a league is its commissioner. The grant is a row in
 * `competition_commissioners`, the same one an admin would insert by hand, so
 * every existing guard treats them as league staff with nothing special about
 * having been first.
 */
import { Form, Link, redirect } from "react-router";

import type { Route } from "./+types/league-new";
import { getDb } from "~/lib/db/index.ts";
import { requireAuthContext } from "~/lib/authz/guards.server.ts";
import {
  createLeague,
  leagueAllowanceFor,
  slugTaken,
  suggestSlug,
} from "~/lib/eternal.server.ts";
import {
  isValidSlug,
  leaguePath,
  RESERVED_SLUGS,
  slugify,
} from "~/lib/league-url.ts";
import { RULESETS, TEAM_STYLES, toTeamStyle } from "~/lib/rules/index.ts";

export function meta(_: Route.MetaArgs) {
  return [{ title: "Start a league — BB Leagues" }];
}

const ADDRESS_RULE =
  "An address may use lowercase letters, numbers and hyphens only, and cannot start or end with a hyphen.";

export async function loader({ request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  const { user } = await requireAuthContext(request, env);
  return { allowance: await leagueAllowanceFor(db, user) };
}

export async function action({ request, context }: Route.ActionArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  const { user } = await requireAuthContext(request, env);

  const form = await request.formData();
  const name = String(form.get("name") ?? "").trim();
  const typedSlug = String(form.get("slug") ?? "").trim().toLowerCase();
  const style = toTeamStyle(form.get("style"));
  // Whatever happens next, the coach gets their typing back.
  const values = { name, slug: typedSlug, style };

  // The cap is enforced HERE, not by the form: the button being hidden proves
  // nothing about the request that arrives.
  const allowance = await leagueAllowanceFor(db, user);
  if (!allowance.allowed) return { error: allowance.reason, values };

  if (!name) return { error: "A league needs a name.", values };

  // Blank address means "derive it from the name", which is what a coach who
  // ignored the field expects. Anything they typed is taken literally —
  // silently rewriting an address hands them a league at a URL they never
  // chose (the same rule the settings page follows).
  const slug = typedSlug || slugify(name);
  if (!slug) {
    return {
      error: "That name gives no usable address. Type one below.",
      values,
      suggestion: "",
    };
  }
  if (RESERVED_SLUGS.has(slug)) {
    // Shaped fine, but the app answers at /league/new itself — say so rather
    // than reciting the character rules the coach did not break.
    return {
      error: `${leaguePath(slug)} is reserved. Choose another address.`,
      values,
      suggestion: await suggestSlug(db, name),
    };
  }
  if (!isValidSlug(slug) || slugify(slug) !== slug) {
    return { error: ADDRESS_RULE, values, suggestion: await suggestSlug(db, name) };
  }
  if (await slugTaken(db, slug)) {
    return {
      error: `Another league already answers at ${leaguePath(slug)}.`,
      values,
      suggestion: await suggestSlug(db, typedSlug || name),
    };
  }

  const { league, error } = await createLeague(db, {
    name,
    slug,
    style,
    ownerId: user.id,
  });
  if (error || !league) return { error: error ?? "Something went wrong.", values };

  throw redirect(leaguePath(league.slug));
}

export default function LeagueNew({ loaderData, actionData }: Route.ComponentProps) {
  const { allowance } = loaderData;
  const values = actionData?.values;
  const style = values?.style ?? "elevens";

  if (!allowance.allowed) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold text-blood-bright">Start a league</h1>
        <p className="rounded border border-blood/50 bg-blood/10 p-3 text-sm text-blood-bright">
          {allowance.reason}
        </p>
        <Link to="/leagues" className="text-sm text-gold hover:underline">
          Every league on the site
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-blood-bright">Start a league</h1>
        <p className="mt-1 text-sm text-muted">
          You will be its commissioner.{" "}
          {allowance.remaining === null
            ? null
            : `${allowance.remaining} of your ${allowance.limit} left.`}
        </p>
      </div>

      <Form method="post" className="space-y-5">
        <label className="block text-sm">
          <span className="block text-muted">League name</span>
          <input
            name="name"
            defaultValue={values?.name ?? ""}
            required
            className="mt-1 w-full max-w-sm rounded border border-line bg-surface px-3 py-2"
          />
        </label>

        <label className="block text-sm">
          <span className="block text-muted">Address</span>
          <span className="mt-1 flex max-w-sm items-center rounded border border-line bg-surface">
            <span className="pl-3 text-muted">/league/</span>
            <input
              name="slug"
              defaultValue={values?.slug || actionData?.suggestion || ""}
              pattern="[a-z0-9]+(-[a-z0-9]+)*"
              placeholder="from the name"
              className="w-full bg-transparent py-2 pr-3 pl-0.5"
            />
          </span>
          <span className="mt-1 block text-xs text-muted">
            Left blank, it comes from the name. Changing it later breaks every
            link to the league.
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
          <p className="text-xs text-muted">
            Fixed once the league has teams — they are drafted against these rules.
          </p>
        </fieldset>

        {actionData?.error && (
          <p className="rounded border border-blood/50 bg-blood/10 p-3 text-sm text-blood-bright">
            {actionData.error}
          </p>
        )}

        <button className="rounded bg-blood px-4 py-2 font-medium text-paper hover:bg-blood-bright">
          Create league
        </button>
      </Form>
    </div>
  );
}
