import { Link } from "react-router";
import { inArray } from "drizzle-orm";

import type { Route } from "./+types/stats";
import { getDb } from "~/lib/db/index.ts";
import { playerLabel } from "~/lib/players.ts";
import { matchEvents, matches, players, teams } from "~/lib/db/schema.ts";
import { requireFlag } from "~/lib/flags.server.ts";
import {
  currentStreak,
  draftedByTeam,
  racialRecords,
  resultsForTeam,
  tallyPlayerEvents,
  type PlayerTally,
} from "~/lib/stats.ts";

export function meta(_: Route.MetaArgs) {
  return [{ title: "Stats — BB Leagues" }];
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  await requireFlag("statsViews", env, db);

  // The eternal league has one competition and no seasons, so every stat here
  // is all-time by definition — there is no scope left to select.
  const committed = await db
    .select({
      id: matches.id,
      homeTeamId: matches.homeTeamId,
      awayTeamId: matches.awayTeamId,
      homeScore: matches.homeScore,
      awayScore: matches.awayScore,
      state: matches.state,
    })
    .from(matches);
  const matchIds = committed.map((m) => m.id);

  const scopedTeams = await db
    .select({ id: teams.id, teamDefName: teams.teamDefName, name: teams.displayName })
    .from(teams);
  const racial = racialRecords(scopedTeams, committed);
  const streaks = scopedTeams
    .map((t) => ({ name: t.name, streak: currentStreak(resultsForTeam(t.id, committed)) }))
    .filter((s) => (s.streak.kind === "W" || s.streak.kind === "L") && s.streak.length >= 2)
    .sort((a, b) => b.streak.length - a.streak.length)
    .slice(0, 10);

  // Players signed away by Sevens' "The Draft", by team. A league-wide scan of
  // two columns, alongside the snapshot the rest of this page already does.
  const departedRows = await db
    .select({ teamId: players.teamId, departed: players.departed })
    .from(players);
  const drafted = draftedByTeam(
    departedRows,
    scopedTeams.map((t) => ({ id: t.id, name: t.name })),
  );

  const events = matchIds.length
    ? await db
        .select({ playerId: matchEvents.playerId, type: matchEvents.type })
        .from(matchEvents)
        .where(inArray(matchEvents.matchId, matchIds))
    : [];

  const tally = tallyPlayerEvents(events);
  const playerIds = [...tally.keys()];
  const playerRows = playerIds.length
    ? await db
        .select({ id: players.id, name: players.name, number: players.number, positionName: players.positionName, teamId: players.teamId })
        .from(players)
        .where(inArray(players.id, playerIds))
    : [];
  const teamIds = [...new Set(playerRows.map((p) => p.teamId))];
  const teamNames = teamIds.length
    ? await db.select({ id: teams.id, name: teams.displayName }).from(teams).where(inArray(teams.id, teamIds))
    : [];
  const teamName = new Map(teamNames.map((t) => [t.id, t.name]));
  const pInfo = new Map(playerRows.map((p) => [p.id, { name: playerLabel(p), team: teamName.get(p.teamId) ?? "" }]));

  const rows = playerIds.map((id) => ({
    id,
    name: pInfo.get(id)?.name ?? id,
    team: pInfo.get(id)?.team ?? "",
    ...(tally.get(id) as PlayerTally),
  }));

  const top = (key: keyof PlayerTally) =>
    [...rows].filter((r) => r[key] > 0).sort((a, b) => b[key] - a[key]).slice(0, 10);

  return {
    scorers: top("touchdowns"),
    bruisers: top("casualties"),
    mvps: top("mvps"),
    racial,
    drafted,
    streaks: streaks.map((s) => ({ name: s.name, label: `${s.streak.length}${s.streak.kind}` })),
  };
}

type BoardRow = { id: string; name: string; team: string } & PlayerTally;

function Board({ title, rows, statKey }: { title: string; rows: BoardRow[]; statKey: keyof PlayerTally }) {
  return (
    <section>
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-muted">No data.</p>
      ) : (
        <ol className="space-y-1 text-sm">
          {rows.map((r, i) => (
            <li key={r.id} className="flex justify-between">
              <span>{i + 1}. {r.name} <span className="text-muted">({r.team})</span></span>
              <strong className="text-gold">{r[statKey]}</strong>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export default function Stats({ loaderData }: Route.ComponentProps) {
  const d = loaderData;
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <Link to="/" className="text-sm text-muted hover:text-gold">← Home</Link>
        <Link to="/head-to-head" className="text-sm text-gold hover:underline">Head-to-head →</Link>
      </div>
      <h1 className="text-2xl font-bold text-blood-bright">Stats</h1>

      <Board title="Top scorers (TDs)" rows={d.scorers} statKey="touchdowns" />
      <Board title="Most casualties" rows={d.bruisers} statKey="casualties" />
      <Board title="Most MVPs" rows={d.mvps} statKey="mvps" />

      <section>
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">By race (W-D-L)</h2>
        {d.racial.length === 0 ? (
          <p className="text-sm text-muted">No data.</p>
        ) : (
          <ol className="space-y-1 text-sm">
            {d.racial.map((r) => (
              <li key={r.race} className="flex justify-between">
                <span>{r.race}</span>
                <span className="text-muted">{r.wins}-{r.draws}-{r.losses}</span>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section>
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">Lost to the Draft</h2>
        {d.drafted.length === 0 ? (
          <p className="text-sm text-muted">Nobody has been signed away yet.</p>
        ) : (
          <ol className="space-y-1 text-sm">
            {d.drafted.map((r) => (
              <li key={r.teamId} className="flex justify-between">
                <Link to={`/teams/${r.teamId}`} className="hover:text-gold">{r.team}</Link>
                <strong className="text-gold">{r.lost}</strong>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section>
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">Current streaks</h2>
        {d.streaks.length === 0 ? (
          <p className="text-sm text-muted">No streaks of 2+.</p>
        ) : (
          <ol className="space-y-1 text-sm">
            {d.streaks.map((s) => (
              <li key={s.name} className="flex justify-between">
                <span>{s.name}</span>
                <strong className={s.label.endsWith("W") ? "text-emerald-400" : "text-blood-bright"}>{s.label}</strong>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
