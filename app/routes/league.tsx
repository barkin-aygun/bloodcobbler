/**
 * The eternal league ladder — the public face of the whole app.
 *
 * A perpetual league has no season to reset and no fixture list, so teams arrive
 * whenever they like and play as often as they like. A cumulative points table
 * would just rank teams by how much they play, so the ladder ranks by points per
 * game and holds a team as *provisional* until it has enough games to mean
 * something. CTV rides alongside every row: it is how teams are compared here,
 * and how far a team has come from the value it registered at.
 */
import { Link } from "react-router";

import type { Route } from "./+types/league";
import { getDb } from "~/lib/db/index.ts";
import {
  ETERNAL_LEAGUE_NAME,
  loadLeagueSnapshot,
  resolveLeague,
} from "~/lib/eternal.server.ts";
import {
  MIN_RANKED_GAMES,
  formatRecord,
  laddersByStyle,
} from "~/lib/eternal.ts";
import { RULESETS, TEAM_STYLES, type TeamStyle } from "~/lib/rules/index.ts";

export function meta(_: Route.MetaArgs) {
  return [
    { title: "The Eternal League — Bloodcobbler" },
    {
      name: "description",
      content:
        "The standing ladder of the eternal league: every team, its record and its Current Team Value.",
    },
  ];
}

function kgp(n: number): string {
  return `${Math.round(n / 1000).toLocaleString()}k`;
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const db = getDb(context.cloudflare.env);
  // The host decides which community's ladder this is.
  const resolved = await resolveLeague(db, request);
  const { league, teams, matches } = await loadLeagueSnapshot(db, resolved);
  // One ladder per style: 11s and 7s teams never meet, so ranking them against
  // each other would compare teams that cannot play.
  const ladders = laddersByStyle(teams, matches);
  const meta = new Map(teams.map((t) => [t.id, t]));

  const decorate = (r: (typeof ladders)[TeamStyle][number]) => {
    const t = meta.get(r.teamId)!;
    return {
      ...r,
      displayName: t.displayName,
      teamDefName: t.teamDefName,
      ownerHandle: t.ownerHandle,
      ownerId: t.ownerId,
      foundedCtv: t.foundedCtv,
    };
  };

  return {
    leagueName: league?.name ?? ETERNAL_LEAGUE_NAME,
    rowsByStyle: {
      elevens: ladders.elevens.map(decorate),
      sevens: ladders.sevens.map(decorate),
    },
    teamCount: teams.length,
    gamesPlayed: matches.filter(
      (m) => m.state === "committed" && m.homeScore !== null,
    ).length,
    coachCount: new Set(teams.map((t) => t.ownerId)).size,
  };
}

type Row = Awaited<ReturnType<typeof loader>>["rowsByStyle"]["elevens"][number];

function pct(n: number): string {
  return `${Math.round(n * 100)}%`;
}

/** CTV growth since registration, or null when the team predates tracking. */
function growth(row: Row): string | null {
  if (row.foundedCtv === null) return null;
  const delta = row.ctv - row.foundedCtv;
  if (delta === 0) return "±0";
  return `${delta > 0 ? "+" : "−"}${kgp(Math.abs(delta))}`;
}

function LadderTable({ rows, showRank }: { rows: Row[]; showRank: boolean }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-line">
      <table className="w-full min-w-[760px] text-sm">
        <thead className="bg-surface-2 text-left text-xs uppercase text-muted">
          <tr>
            <th className="px-3 py-2">{showRank ? "#" : ""}</th>
            <th className="px-3 py-2">Team</th>
            <th className="px-3 py-2">Coach</th>
            <th className="px-3 py-2 text-right">P</th>
            <th className="px-3 py-2">W-D-L</th>
            <th className="px-3 py-2 text-right">Pts/game</th>
            <th className="px-3 py-2 text-right">Win %</th>
            <th className="px-3 py-2 text-right">TD±</th>
            <th className="px-3 py-2 text-right">CTV</th>
            <th className="px-3 py-2 text-right">Since founding</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.teamId} className="border-t border-line">
              <td className="px-3 py-2 text-muted">{r.rank ?? "—"}</td>
              <td className="px-3 py-2">
                <Link
                  to={`/teams/${r.teamId}`}
                  className="font-medium hover:text-gold"
                >
                  {r.displayName}
                </Link>
                <div className="text-xs text-muted">{r.teamDefName}</div>
              </td>
              <td className="px-3 py-2 text-muted">{r.ownerHandle}</td>
              <td className="px-3 py-2 text-right">{r.played}</td>
              <td className="px-3 py-2">{formatRecord(r)}</td>
              <td className="px-3 py-2 text-right">
                {r.played === 0 ? "—" : r.pointsPerGame.toFixed(2)}
              </td>
              <td className="px-3 py-2 text-right">
                {r.played === 0 ? "—" : pct(r.winRate)}
              </td>
              <td className="px-3 py-2 text-right">
                {r.touchdownsFor - r.touchdownsAgainst}
              </td>
              <td className="px-3 py-2 text-right font-medium">{kgp(r.ctv)}</td>
              <td className="px-3 py-2 text-right text-muted">
                {growth(r) ?? "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted">
      {children}
    </h2>
  );
}

export default function League({ loaderData }: Route.ComponentProps) {
  const { leagueName, rowsByStyle, teamCount, gamesPlayed, coachCount } = loaderData;

  // Only show a style's ladder once someone plays it, so a league that never
  // touches Sevens is not permanently advertising an empty table.
  const played = TEAM_STYLES.filter((s) => rowsByStyle[s].length > 0);

  return (
    <div className="space-y-10">
      <section>
        <h1 className="text-2xl font-bold text-blood-bright">{leagueName}</h1>
        <p className="mt-1 text-sm text-muted">
          {teamCount} teams · {coachCount} coaches · {gamesPlayed} games played.
          It does not end.
        </p>
        <div className="mt-4 flex flex-wrap gap-3">
          <Link
            to="/games/new"
            className="rounded bg-blood px-4 py-2 text-sm font-medium text-parchment hover:bg-blood-bright"
          >
            Challenge a team
          </Link>
          <Link
            to="/teams/register"
            className="rounded border border-line px-4 py-2 text-sm hover:border-gold hover:text-gold"
          >
            Register a team
          </Link>
        </div>
      </section>

      {teamCount === 0 ? (
        <p className="text-sm text-muted">
          No teams have joined yet.{" "}
          <Link to="/teams/new" className="text-gold hover:underline">
            Be the first.
          </Link>
        </p>
      ) : (
        played.map((style) => (
          <StyleLadder
            key={style}
            style={style}
            rows={rowsByStyle[style]}
            // With both games in play, say which ladder is which.
            labelled={played.length > 1}
          />
        ))
      )}
    </div>
  );
}

function StyleLadder({
  style,
  rows,
  labelled,
}: {
  style: TeamStyle;
  rows: Row[];
  labelled: boolean;
}) {
  const ranked = rows.filter((r) => !r.retired && !r.provisional);
  const provisional = rows.filter((r) => !r.retired && r.provisional);
  const retired = rows.filter((r) => r.retired);
  const ruleset = RULESETS[style];

  return (
    <section className="space-y-8">
      {labelled && (
        <div className="border-b border-line pb-2">
          <h2 className="text-lg font-bold text-gold">
            {ruleset.label} · {ruleset.name}
          </h2>
          <p className="text-xs text-muted">
            {rows.length} teams. {ruleset.label} teams are ranked among
            themselves — they never play the other game.
          </p>
        </div>
      )}

      {ranked.length > 0 && (
        <section>
          <SectionHeading>The ladder</SectionHeading>
          <LadderTable rows={ranked} showRank />
        </section>
      )}

      {provisional.length > 0 && (
        <section>
          <SectionHeading>Still proving themselves</SectionHeading>
          <p className="mb-3 text-xs text-muted">
            Ranked once they have played {MIN_RANKED_GAMES} games.
          </p>
          <LadderTable rows={provisional} showRank={false} />
        </section>
      )}

      {retired.length > 0 && (
        <section>
          <SectionHeading>Retired</SectionHeading>
          <LadderTable rows={retired} showRank={false} />
        </section>
      )}
    </section>
  );
}
