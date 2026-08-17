/**
 * The league directory — what the apex domain serves.
 *
 * One Worker hosts every community's league, each on its own subdomain. A
 * request that arrives on a host claiming no league (bb-league.com itself, or a
 * subdomain nobody has claimed yet) lands here rather than on some arbitrary
 * community's ladder.
 */
import { Link } from "react-router";

import type { Route } from "./+types/leagues";
import { getDb } from "~/lib/db/index.ts";
import { leagueDirectory } from "~/lib/eternal.server.ts";
import { RULESETS } from "~/lib/rules/index.ts";

export function meta(_: Route.MetaArgs) {
  return [
    { title: "Leagues — Bloodcobbler" },
    {
      name: "description",
      content:
        "Every eternal Blood Bowl league on this site, and the game each one plays.",
    },
  ];
}

export async function loader({ context }: Route.LoaderArgs) {
  const db = getDb(context.cloudflare.env);
  return { leagues: await leagueDirectory(db) };
}

export default function Leagues({ loaderData }: Route.ComponentProps) {
  const { leagues } = loaderData;

  return (
    <div className="space-y-8">
      <section>
        <h1 className="text-2xl font-bold text-blood-bright">Eternal leagues</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Each league is its own community, on its own address, with its own
          ladder and its own commissioners. A league never ends, and a coach's
          sign-in works across all of them.
        </p>
      </section>

      {leagues.length === 0 ? (
        <p className="text-sm text-muted">No leagues have been created yet.</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {leagues.map((l) => {
            const ruleset = RULESETS[l.style];
            const href = l.hostname ? `https://${l.hostname}` : "/league";
            return (
              <a
                key={l.id}
                href={href}
                className="block rounded-lg border border-line bg-surface p-4 transition-colors hover:border-gold"
              >
                <div className="flex items-baseline justify-between gap-3">
                  <h2 className="font-medium text-parchment">{l.name}</h2>
                  <span
                    className="shrink-0 rounded border border-line px-1.5 py-0.5 text-[10px] uppercase text-gold"
                    title={ruleset.name}
                  >
                    {ruleset.label}
                  </span>
                </div>
                {l.hostname && (
                  <div className="mt-1 text-xs text-muted">{l.hostname}</div>
                )}
                <div className="mt-3 text-sm text-muted">
                  {l.teamCount} {l.teamCount === 1 ? "team" : "teams"} ·{" "}
                  {l.gamesPlayed}{" "}
                  {l.gamesPlayed === 1 ? "game played" : "games played"}
                </div>
              </a>
            );
          })}
        </div>
      )}

      <p className="text-xs text-muted">
        Running a community and want a league here?{" "}
        <Link to="/feedback" className="text-gold hover:underline">
          Get in touch.
        </Link>
      </p>
    </div>
  );
}
