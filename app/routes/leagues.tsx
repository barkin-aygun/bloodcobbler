/**
 * The league directory — what the apex domain serves.
 *
 * One Worker hosts every community's league, each at its own path. `/` lands
 * here whenever the install has more than one league, because there is no
 * single ladder `/` could honestly mean. An unclaimed subdomain lands here too,
 * rather than on some arbitrary community's ladder.
 */
import type { Route } from "./+types/leagues";
import { getDb } from "~/lib/db/index.ts";
import { leagueAllowanceFor, leagueDirectory } from "~/lib/eternal.server.ts";
import { getOptionalUser } from "~/lib/authz/guards.server.ts";
import { leaguePath } from "~/lib/league-url.ts";
import { Link } from "react-router";
import { RULESETS, TEAM_STYLES } from "~/lib/rules/index.ts";

export function meta(_: Route.MetaArgs) {
  return [
    { title: "Leagues — BB Leagues" },
    {
      name: "description",
      content:
        "Every eternal Blood Bowl league on this site, and the game each one plays.",
    },
  ];
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  // Signing in is what makes starting a league possible, so a signed-out
  // visitor is told nothing about limits — the directory just lists leagues.
  const user = await getOptionalUser(request, env);
  return {
    leagues: await leagueDirectory(db),
    allowance: user ? await leagueAllowanceFor(db, user) : null,
  };
}

export default function Leagues({ loaderData }: Route.ComponentProps) {
  const { leagues, allowance } = loaderData;

  return (
    <div className="space-y-8">
      {allowance && (
        <section className="flex justify-end">
          {allowance.allowed ? (
            <Link
              to="/league/new"
              className="rounded bg-blood px-4 py-2 font-label text-xs uppercase text-paper hover:bg-blood-bright"
            >
              Start a league
            </Link>
          ) : (
            <span className="text-xs text-ink-soft">{allowance.reason}</span>
          )}
        </section>
      )}

      {leagues.length === 0 ? (
        <p className="text-sm text-ink-soft">
          No leagues have been created yet.{" "}
          {/* A capped coach has already been told why in the header above. */}
          {allowance?.allowed && (
            <Link to="/league/new" className="text-blood hover:underline">
              Start the first one.
            </Link>
          )}
          {!allowance && (
            <Link to="/login" className="text-blood hover:underline">
              Sign in to start one.
            </Link>
          )}
        </p>
      ) : (
        <div className="space-y-10">
          {TEAM_STYLES.map((style) => {
            const ruleset = RULESETS[style];
            const styleLeagues = leagues.filter((l) => l.style === style);
            if (styleLeagues.length === 0) return null;
            return (
              <section key={style} className="space-y-3">
                {/* The eyebrow names the game, and the hairline under it runs
                    the full width — a printed section rule on the sheet. */}
                <h2 className="border-b border-rule pb-2 font-label text-xs uppercase text-ink-soft">
                  {ruleset.name}
                </h2>
                {/* auto-fit fills the row at any count: cards share it when
                    there are several, a lone card stretches across. min() keeps
                    the track from exceeding a narrow window. Cards stay roomy
                    rather than packing in as many as fit — they're meant to
                    carry more later (crest, standings, league colours). */}
                <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(24rem,100%),1fr))]">
                  {styleLeagues.map((l) => {
                    const href = leaguePath(l.slug);
                    return (
                      <Link
                        key={l.id}
                        to={href}
                        className="group flex h-full flex-col justify-between gap-8 rounded border border-rule bg-paper p-6 transition-colors hover:border-ink"
                      >
                        <div className="flex items-start justify-between gap-4">
                          <h3 className="font-display text-2xl uppercase leading-none text-ink">
                            {l.name}
                          </h3>
                          <span
                            className="shrink-0 rounded-sm border border-rule px-1.5 py-0.5 font-label text-[10px] uppercase text-gold"
                            title={ruleset.name}
                          >
                            {ruleset.label}
                          </span>
                        </div>
                        <div className="flex items-end justify-between gap-4 text-sm text-ink-soft">
                          {/* An address, so it stays lowercase and literal —
                              it is meant to be read as something you can type. */}
                          <span className="text-ink-soft group-hover:text-blood">
                            {href}
                          </span>
                          <span className="text-right">
                            {l.teamCount} {l.teamCount === 1 ? "team" : "teams"}{" "}
                            · {l.gamesPlayed}{" "}
                            {l.gamesPlayed === 1 ? "game played" : "games played"}
                          </span>
                        </div>
                      </Link>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}

    </div>
  );
}
