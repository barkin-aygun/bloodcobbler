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
import { Form, Link, redirect } from "react-router";

import type { Route } from "./+types/league";
import { getDb } from "~/lib/db/index.ts";
import {
  ETERNAL_LEAGUE_NAME,
  coachTeamsFor,
  loadLeagueSnapshot,
  leagueBySlug,
  requireMovableTeam,
  setTeamLeague,
} from "~/lib/eternal.server.ts";
import { getOptionalUser } from "~/lib/authz/guards.server.ts";
import { leaguePath } from "~/lib/league-url.ts";
import {
  MIN_RANKED_GAMES,
  formatRecord,
  laddersByStyle,
} from "~/lib/eternal.ts";
import { RULESETS, TEAM_STYLES, type TeamStyle } from "~/lib/rules/index.ts";

export function meta({ data }: Route.MetaArgs) {
  // Every league is served from the same origin now, so a fixed title would put
  // the wrong league's name in the tab on all but one of them.
  const name = data?.leagueName ?? "Eternal league";
  return [
    { title: `${name} — BB Leagues` },
    {
      name: "description",
      content: `The standing ladder of ${name}: every team, its record and its Current Team Value.`,
    },
  ];
}

function kgp(n: number): string {
  return `${Math.round(n / 1000).toLocaleString()}k`;
}

export async function loader({ params, request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  // The slug decides which community's ladder this is.
  const resolved = await leagueBySlug(db, params.slug);
  if (!resolved) throw new Response("No such league", { status: 404 });
  const user = await getOptionalUser(request, env);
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

  // What this coach can do about not being in the league yet. Teams of the
  // wrong game are left out entirely rather than shown and refused: a coach
  // should never have to learn that 7s and 11s are separate ladders to work
  // out why their team is not in the list.
  const mine = user ? await coachTeamsFor(db, user.id, resolved) : [];
  const sameGame = mine.filter((t) => t.style === resolved.style && !t.retired);
  const join = {
    signedIn: Boolean(user),
    slug: resolved.slug,
    style: resolved.style,
    members: sameGame
      .filter((t) => t.member)
      .map((t) => ({ id: t.id, displayName: t.displayName })),
    candidates: sameGame
      .filter((t) => !t.member && t.movable)
      .map((t) => ({
        id: t.id,
        displayName: t.displayName,
        teamDefName: t.teamDefName,
        elsewhere: t.competitionId !== null,
      })),
    // Teams that would fit but are anchored by their record elsewhere. Counted
    // only so the page can explain an otherwise empty picker.
    pinned: sameGame.filter((t) => !t.member && !t.movable).length,
  };

  return {
    join,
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

/**
 * Join this league with a team the coach already has.
 *
 * Lives on the ladder rather than posting away to the team, because the team is
 * what the form picks — and a refusal then comes straight back as this page's
 * `actionData`, next to the picker that caused it.
 */
export async function action({ params, request, context }: Route.ActionArgs) {
  const form = await request.formData();
  const { db, team } = await requireMovableTeam(
    request,
    context.cloudflare.env,
    String(form.get("teamId") ?? ""),
  );

  const { ok, reason } = await setTeamLeague(db, team, String(params.slug));
  if (!ok) return { error: reason };
  throw redirect(leaguePath(String(params.slug)));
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

export default function League({ loaderData, actionData }: Route.ComponentProps) {
  const { join, leagueName, rowsByStyle, teamCount, gamesPlayed, coachCount } =
    loaderData;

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
            to={`/games/new?league=${join.slug}`}
            className="rounded bg-blood px-4 py-2 text-sm font-medium text-paper hover:bg-blood-bright"
          >
            Challenge a team
          </Link>
        </div>
      </section>

      <JoinCard join={join} error={actionData?.error ?? null} />

      {teamCount === 0 ? (
        <p className="text-sm text-muted">No teams have joined yet.</p>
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

/**
 * "Get a team onto this ladder", in one place.
 *
 * Three ways in, and the coach should not have to know which one they need:
 * a team they already have joins from the picker, a new squad is drafted, a
 * developed squad is registered. Both links carry this league, so the game
 * (11s or 7s) and the league arrive pre-chosen on the other page and the coach
 * is a member the moment the team exists.
 */
function JoinCard({
  join,
  error,
}: {
  join: Route.ComponentProps["loaderData"]["join"];
  error: string | null;
}) {
  const draftHref = `/teams/new?league=${join.slug}`;
  const registerHref = `/teams/register?league=${join.slug}`;

  if (!join.signedIn) {
    return (
      <p className="rounded-lg border border-line bg-surface px-5 py-3 text-sm text-muted">
        <Link to="/login" className="text-gold hover:underline">
          Sign in
        </Link>{" "}
        to bring a team here.
      </p>
    );
  }

  return (
    <section className="rounded-lg border border-line bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-label text-xs uppercase tracking-[0.2em] text-muted">
          Your teams here
        </h2>
        <div className="flex gap-3 text-xs">
          <Link to={draftHref} className="text-gold hover:underline">
            + Draft a team
          </Link>
          <Link to={registerHref} className="text-gold hover:underline">
            + Register a developed team
          </Link>
        </div>
      </div>

      {join.members.length > 0 ? (
        <p className="mt-2 text-sm">
          {join.members.map((m, i) => (
            <span key={m.id}>
              {i > 0 && <span className="text-muted"> · </span>}
              <Link to={`/teams/${m.id}`} className="text-parchment hover:text-gold">
                {m.displayName}
              </Link>
            </span>
          ))}
        </p>
      ) : (
        <p className="mt-2 text-sm text-muted">
          You have no team in this league yet.
        </p>
      )}

      {join.candidates.length > 0 && (
        <Form method="post" className="mt-3 flex flex-wrap items-center gap-2">
          <select
            name="teamId"
            defaultValue={join.candidates[0]!.id}
            className="rounded border border-line bg-surface px-3 py-2 text-sm"
          >
            {join.candidates.map((c) => (
              <option key={c.id} value={c.id}>
                {c.displayName} · {c.teamDefName}
                {c.elsewhere ? " (in another league)" : ""}
              </option>
            ))}
          </select>
          <button className="rounded bg-blood px-4 py-2 text-sm font-medium text-paper hover:bg-blood-bright">
            Join with this team
          </button>
        </Form>
      )}

      {join.candidates.length === 0 && join.pinned > 0 && (
        <p className="mt-2 text-xs text-muted">
          Your other {join.pinned === 1 ? "team has" : "teams have"} played
          elsewhere, and a record stays with the ladder it was earned on. Draft
          or register one here instead.
        </p>
      )}

      {error && (
        <p className="mt-3 rounded border border-blood/50 bg-blood/10 p-2 text-sm text-blood-bright">
          {error}
        </p>
      )}
    </section>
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
          <p className="text-xs text-muted">{rows.length} teams</p>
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
