/**
 * The eternal league hub.
 *
 * With no fixture list, nothing tells a coach when to play — so the hub leads
 * with what is actually waiting on them (a result to confirm, a game to file),
 * then their teams with the CTV they would take into a challenge, then the top
 * of the ladder and the league's recent form.
 */
import { Link, redirect } from "react-router";

import type { Route } from "./+types/home";
import { Banner } from "~/components/banner.tsx";
import { getOptionalAuthContext } from "~/lib/authz/guards.server.ts";
import { getDb } from "~/lib/db/index.ts";
import {
  loadLeagueSnapshot,
  resolveLeague,
  ETERNAL_LEAGUE_NAME,
  type LeagueMatch,
} from "~/lib/eternal.server.ts";
import { formatRecord, ladderRowFor, laddersByStyle } from "~/lib/eternal.ts";
import { RULESETS, TEAM_STYLES } from "~/lib/rules/index.ts";

export function meta(_: Route.MetaArgs) {
  return [
    { title: "Bloodcobbler — The Eternal League" },
    {
      name: "description",
      content:
        "A Blood Bowl 2025 league that never ends. Bring a team at any progression and play anyone.",
    },
  ];
}

function kgp(n: number): string {
  return `${Math.round(n / 1000).toLocaleString()}k`;
}

const LADDER_PREVIEW = 5;
const RECENT_GAMES = 6;

export async function loader({ request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  const auth = await getOptionalAuthContext(request, env);

  const league = await resolveLeague(db, request);
  // The apex (and any host claiming no league) shows the directory instead of
  // some arbitrary community's hub.
  if (!league) throw redirect("/leagues");
  const { teams, matches } = await loadLeagueSnapshot(db, league);
  const ladders = laddersByStyle(teams, matches);
  // The hub preview shows the top of EACH game's ladder: an 11s team and a 7s
  // team are not comparable, so a single merged top-five would be a fiction.
  const ladder = TEAM_STYLES.flatMap((s) => ladders[s]);
  const stylesInPlay = TEAM_STYLES.filter((s) => ladders[s].length > 0);
  const byId = new Map(teams.map((t) => [t.id, t]));

  const nameOf = (id: string) => byId.get(id)?.displayName ?? "Unknown team";

  const committed = matches
    .filter((m) => m.state === "committed" && m.homeScore !== null)
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
    .slice(0, RECENT_GAMES)
    .map((m) => ({
      id: m.id,
      line: `${nameOf(m.homeTeamId)} ${m.homeScore}–${m.awayScore} ${nameOf(m.awayTeamId)}`,
    }));

  const topLadder = TEAM_STYLES.flatMap((style) =>
    ladders[style]
      .filter((r) => !r.retired && !r.provisional)
      .slice(0, LADDER_PREVIEW)
      .map((r) => ({
        teamId: r.teamId,
        rank: r.rank,
        name: nameOf(r.teamId),
        record: formatRecord(r),
        ctv: byId.get(r.teamId)?.ctv ?? 0,
        // Labelled only when both games are actually being played.
        styleLabel: stylesInPlay.length > 1 ? RULESETS[style].label : null,
      })),
  );

  const summary = {
    leagueName: league?.name ?? ETERNAL_LEAGUE_NAME,
    teamCount: teams.filter((t) => !t.retired).length,
    coachCount: new Set(teams.map((t) => t.ownerId)).size,
    gamesPlayed: matches.filter(
      (m) => m.state === "committed" && m.homeScore !== null,
    ).length,
  };

  if (!auth) {
    return { user: null, summary, topLadder, committed, myTeams: [], waiting: [] };
  }

  const userId = auth.user.id;
  const mineIds = new Set(
    teams.filter((t) => t.ownerId === userId).map((t) => t.id),
  );

  const myTeams = teams
    .filter((t) => t.ownerId === userId)
    .map((t) => {
      const row = ladderRowFor(ladder, t.id);
      return {
        id: t.id,
        displayName: t.displayName,
        teamDefName: t.teamDefName,
        ctv: t.ctv,
        retired: t.retired,
        record: row ? formatRecord(row) : "0-0-0",
      };
    })
    .sort((a, b) => Number(a.retired) - Number(b.retired) || b.ctv - a.ctv);

  /** Games involving one of my teams that are waiting on somebody's move. */
  const involvesMe = (m: LeagueMatch) =>
    mineIds.has(m.homeTeamId) || mineIds.has(m.awayTeamId);

  const waiting = matches
    .filter((m) => m.state !== "committed" && involvesMe(m))
    .map((m) => {
      // A coach may not confirm their own report, so the ball is in the other
      // coach's court whenever they were the one who filed it.
      const mineFiled = m.filedById === userId;
      const action =
        m.state === "awaiting_confirm"
          ? mineFiled
            ? "Waiting on your opponent to confirm"
            : "Confirm this result"
          : "File the result";
      return {
        id: m.id,
        line: `${nameOf(m.homeTeamId)} vs ${nameOf(m.awayTeamId)}`,
        action,
        actionable: !(m.state === "awaiting_confirm" && mineFiled),
      };
    })
    .sort((a, b) => Number(b.actionable) - Number(a.actionable));

  return {
    user: { handle: auth.user.handle },
    summary,
    topLadder,
    committed,
    myTeams,
    waiting,
  };
}

function SectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted">
      {children}
    </h2>
  );
}

export default function Home({ loaderData }: Route.ComponentProps) {
  const { user, summary, topLadder, committed, myTeams, waiting } = loaderData;

  return (
    <div className="space-y-12">
      <section className="rounded-lg border border-line bg-surface px-6 py-5">
        <h1 className="text-xl font-bold text-blood-bright">
          {summary.leagueName}
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          One Blood Bowl 2025 league that never ends. Bring a team at any
          progression, play anyone in it, and every touchdown, casualty and skill
          is kept for as long as the team lasts. Teams are compared by Current
          Team Value, and the underdog is paid for the gap.
        </p>
        <p className="mt-2 text-xs text-muted">
          {summary.teamCount} active teams · {summary.coachCount} coaches ·{" "}
          {summary.gamesPlayed} games played
        </p>
        <div className="mt-4 flex flex-wrap gap-3">
          {user ? (
            <>
              <Link
                to="/games/new"
                className="rounded bg-blood px-4 py-2 text-sm font-medium text-parchment hover:bg-blood-bright"
              >
                Challenge a team
              </Link>
              <Link
                to="/league"
                className="rounded border border-line px-4 py-2 text-sm hover:border-gold hover:text-gold"
              >
                The ladder
              </Link>
            </>
          ) : (
            <>
              <Link
                to="/login"
                className="rounded bg-blood px-4 py-2 text-sm font-medium text-parchment hover:bg-blood-bright"
              >
                Sign in
              </Link>
              <Link
                to="/league"
                className="rounded border border-line px-4 py-2 text-sm hover:border-gold hover:text-gold"
              >
                The ladder
              </Link>
            </>
          )}
        </div>
      </section>

      {user && waiting.length > 0 && (
        <section>
          <SectionHeading>Waiting on you</SectionHeading>
          <div className="space-y-2">
            {waiting.map((w) => (
              <Link
                key={w.id}
                to={`/matches/${w.id}`}
                className={`flex items-center justify-between gap-4 rounded-lg border px-5 py-3 text-sm transition-colors hover:border-gold ${
                  w.actionable
                    ? "border-gold/40 bg-surface"
                    : "border-line bg-surface"
                }`}
              >
                <span className="truncate font-medium">{w.line}</span>
                <span
                  className={`shrink-0 text-xs ${
                    w.actionable ? "text-gold" : "text-muted"
                  }`}
                >
                  {w.action}
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {user && (
        <section>
          <div className="mb-3 flex items-center justify-between">
            <SectionHeading>My teams</SectionHeading>
            <div className="flex gap-3 text-xs">
              <Link to="/teams/new" className="text-gold hover:underline">
                + Draft a team
              </Link>
              <Link to="/teams/register" className="text-gold hover:underline">
                + Register a team
              </Link>
            </div>
          </div>
          {myTeams.length === 0 ? (
            <p className="text-sm text-muted">
              You have no teams yet.{" "}
              <Link to="/teams/new" className="text-gold hover:underline">
                Draft a rookie squad
              </Link>{" "}
              or{" "}
              <Link to="/teams/register" className="text-gold hover:underline">
                register one you already play
              </Link>
              .
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {myTeams.map((t) => (
                <Banner
                  key={t.id}
                  to={`/teams/${t.id}`}
                  name={t.displayName}
                  meta={`${t.teamDefName} · ${t.record}${
                    t.retired ? " · retired" : ""
                  }`}
                  stat={{ label: "CTV", value: kgp(t.ctv) }}
                />
              ))}
            </div>
          )}
        </section>
      )}

      {topLadder.length > 0 && (
        <section>
          <div className="mb-3 flex items-center justify-between">
            <SectionHeading>Top of the ladder</SectionHeading>
            <Link to="/league" className="text-xs text-gold hover:underline">
              Full ladder
            </Link>
          </div>
          <div className="overflow-hidden rounded-lg border border-line">
            <table className="w-full text-sm">
              <tbody>
                {topLadder.map((r) => (
                  <tr key={r.teamId} className="border-b border-line last:border-0">
                    <td className="w-10 px-3 py-2 text-muted">{r.rank}</td>
                    <td className="px-3 py-2">
                      <Link
                        to={`/teams/${r.teamId}`}
                        className="font-medium hover:text-gold"
                      >
                        {r.name}
                      </Link>
                      {r.styleLabel && (
                        <span className="ml-2 rounded border border-line px-1.5 py-0.5 text-[10px] uppercase text-muted">
                          {r.styleLabel}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-muted">{r.record}</td>
                    <td className="px-3 py-2 text-right font-medium text-gold">
                      {kgp(r.ctv)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {committed.length > 0 && (
        <section>
          <SectionHeading>Recent results</SectionHeading>
          <div className="space-y-2">
            {committed.map((m) => (
              <Link
                key={m.id}
                to={`/matches/${m.id}`}
                className="block rounded-lg border border-line bg-surface px-5 py-3 text-sm transition-colors hover:border-gold"
              >
                {m.line}
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
