/**
 * Challenge any team in the eternal league.
 *
 * This replaces fixture generation. There is no schedule to draw from and no
 * division to stay inside: a coach picks one of their own teams and any other
 * active team, and the game exists. Because the two sides can be at wildly
 * different progressions, the screen leads with the CTV gap and the petty cash
 * it earns the underdog — that comparison is what stands in for seeding here.
 *
 * The created match starts `scheduled` and goes straight to the normal report →
 * confirm → commit wizard, which is unchanged.
 */
import { useMemo, useState } from "react";
import { Form, Link, redirect } from "react-router";

import type { Route } from "./+types/game-new";
import { getDb } from "~/lib/db/index.ts";
import { matches } from "~/lib/db/schema.ts";
import { requireUser } from "~/lib/authz/guards.server.ts";
import { loadLeagueSnapshot, resolveLeague } from "~/lib/eternal.server.ts";
import {
  BALANCE_LABEL,
  computeLadder,
  formatRecord,
  ladderRowFor,
  matchup,
  opponentsByCloseness,
  type MatchupBalance,
} from "~/lib/eternal.ts";
import { canPlay, rulesetFor } from "~/lib/rules/index.ts";

export function meta(_: Route.MetaArgs) {
  return [{ title: "Challenge a team — Bloodcobbler" }];
}

function kgp(n: number): string {
  return `${Math.round(n / 1000).toLocaleString()}k`;
}

/** Colour cue for how lopsided a matchup is. */
const BALANCE_CLASS: Record<MatchupBalance, string> = {
  even: "text-emerald-400",
  slight: "text-emerald-300",
  underdog: "text-gold",
  mismatch: "text-blood-bright",
};

export async function loader({ request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const user = await requireUser(request, env);
  const db = getDb(env);

  const league = await resolveLeague(db, request);
  const { teams, matches: allMatches } = await loadLeagueSnapshot(db, league);
  const ladder = computeLadder(teams, allMatches);

  const active = teams.filter((t) => !t.retired);
  const mine = active.filter((t) => t.ownerId === user.id);

  const url = new URL(request.url);
  const requested = url.searchParams.get("team");
  const challenger =
    mine.find((t) => t.id === requested) ?? mine[0] ?? null;

  const candidates = challenger
    ? opponentsByCloseness(challenger, active).map((o) => {
        const row = ladderRowFor(ladder, o.id);
        return {
          id: o.id,
          displayName: o.displayName,
          teamDefName: o.teamDefName,
          ownerHandle: o.ownerHandle,
          ownerId: o.ownerId,
          ctv: o.ctv,
          gap: o.gap,
          balance: o.balance,
          record: row ? formatRecord(row) : "0-0-0",
          availablePlayers: o.availablePlayers,
        };
      })
    : [];

  return {
    myTeams: mine.map((t) => ({
      id: t.id,
      displayName: t.displayName,
      teamDefName: t.teamDefName,
      ctv: t.ctv,
      style: t.style,
      availablePlayers: t.availablePlayers,
    })),
    challengerId: challenger?.id ?? null,
    challengerCtv: challenger?.ctv ?? 0,
    candidates,
  };
}

export async function action({ request, context }: Route.ActionArgs) {
  const env = context.cloudflare.env;
  const user = await requireUser(request, env);
  const db = getDb(env);
  const form = await request.formData();

  const myTeamId = String(form.get("teamId") ?? "");
  const opponentId = String(form.get("opponentId") ?? "");
  const away = form.get("away") === "on";

  if (!myTeamId || !opponentId) {
    return { errors: ["Pick both a team and an opponent."] };
  }
  if (myTeamId === opponentId) {
    return { errors: ["A team cannot play itself."] };
  }

  // Re-check ownership and eligibility server-side; the form is only a hint.
  // Scoped to THIS league, so a team from another community cannot be named.
  const league = await resolveLeague(db, request);
  if (!league) return { errors: ["This host serves no league."] };
  const { teams } = await loadLeagueSnapshot(db, league);
  const mine = teams.find((t) => t.id === myTeamId);
  const foe = teams.find((t) => t.id === opponentId);
  if (!mine || mine.ownerId !== user.id) {
    return { errors: ["That is not your team."] };
  }
  if (!foe) return { errors: ["That opponent no longer exists."] };
  if (mine.retired || foe.retired) {
    return { errors: ["Retired teams cannot be challenged."] };
  }
  // Eleven-a-side and Sevens are different games on different pitches. The
  // challenge screen never offers the pairing, so this guards a hand-crafted
  // POST rather than a mis-click — but it is the only thing keeping a
  // cross-style match (and the nonsense ladder entry it would create) out.
  if (!canPlay(mine.style, foe.style)) {
    return {
      errors: [
        `${rulesetFor(mine.style).label} teams can only play other ${rulesetFor(mine.style).label} teams.`,
      ],
    };
  }

  const inserted = await db
    .insert(matches)
    .values({
      competitionId: league.id,
      homeTeamId: away ? foe.id : mine.id,
      awayTeamId: away ? mine.id : foe.id,
      state: "scheduled",
    })
    .returning();

  throw redirect(`/matches/${inserted[0]!.id}/report`);
}

export default function GameNew({ loaderData, actionData }: Route.ComponentProps) {
  const { myTeams, challengerId, challengerCtv, candidates } = loaderData;
  const [opponentId, setOpponentId] = useState<string>("");
  const [away, setAway] = useState(false);

  const opponent = useMemo(
    () => candidates.find((c) => c.id === opponentId) ?? null,
    [candidates, opponentId],
  );

  // The same pure comparison the challenge screen is built around.
  const preview = useMemo(() => {
    if (!opponent) return null;
    const mineCtv = challengerCtv;
    const theirs = opponent.ctv;
    return away ? matchup(theirs, mineCtv) : matchup(mineCtv, theirs);
  }, [opponent, challengerCtv, away]);

  /** Which side the petty cash goes to, in plain words. */
  const pettyCashLine = useMemo(() => {
    if (!preview || !opponent || preview.underdog === null) return null;
    const iAmUnderdog = away
      ? preview.underdog === "away"
      : preview.underdog === "home";
    const who = iAmUnderdog ? "You" : opponent.displayName;
    return `${who} take ${kgp(preview.pettyCash)} of petty cash as the underdog.`;
  }, [preview, opponent, away]);

  if (myTeams.length === 0) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold text-blood-bright">Challenge a team</h1>
        <p className="text-sm text-muted">
          You need a team of your own first.{" "}
          <Link to="/teams/new" className="text-gold hover:underline">
            Draft one
          </Link>{" "}
          or{" "}
          <Link to="/teams/register" className="text-gold hover:underline">
            register an existing squad
          </Link>
          .
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-blood-bright">Challenge a team</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Any team may play any other, at any time. Opponents are listed closest
          in Current Team Value first — but a wider gap is perfectly legal, and
          simply hands the underdog more petty cash.
        </p>
      </div>

      {/* Switching the challenger reloads the opponent list from the server. */}
      <Form method="get" className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="block text-muted">Your team</span>
          <select
            name="team"
            defaultValue={challengerId ?? ""}
            className="mt-1 rounded border border-line bg-surface px-3 py-2"
          >
            {myTeams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.displayName} — {t.teamDefName} ({kgp(t.ctv)})
              </option>
            ))}
          </select>
        </label>
        <button className="rounded border border-line px-3 py-2 text-sm hover:border-gold hover:text-gold">
          Switch team
        </button>
      </Form>

      {candidates.length === 0 ? (
        <p className="text-sm text-muted">
          There is no one else to play yet — the league needs a second team.
        </p>
      ) : (
        <Form method="post" className="space-y-5">
          <input type="hidden" name="teamId" value={challengerId ?? ""} />
          <input type="hidden" name="opponentId" value={opponentId} />

          <div className="overflow-x-auto rounded-lg border border-line">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-surface-2 text-left text-xs uppercase text-muted">
                <tr>
                  <th className="px-3 py-2" />
                  <th className="px-3 py-2">Team</th>
                  <th className="px-3 py-2">Coach</th>
                  <th className="px-3 py-2">Record</th>
                  <th className="px-3 py-2">CTV</th>
                  <th className="px-3 py-2">Gap</th>
                </tr>
              </thead>
              <tbody>
                {candidates.map((c) => (
                  <tr
                    key={c.id}
                    className={`border-t border-line ${
                      c.id === opponentId ? "bg-surface-2" : ""
                    }`}
                  >
                    <td className="px-3 py-2">
                      <input
                        type="radio"
                        name="opponentChoice"
                        checked={c.id === opponentId}
                        onChange={() => setOpponentId(c.id)}
                        aria-label={`Challenge ${c.displayName}`}
                      />
                    </td>
                    <td className="px-3 py-2">
                      <div className="font-medium">{c.displayName}</div>
                      <div className="text-xs text-muted">{c.teamDefName}</div>
                    </td>
                    <td className="px-3 py-2 text-muted">{c.ownerHandle}</td>
                    <td className="px-3 py-2">{c.record}</td>
                    <td className="px-3 py-2">{kgp(c.ctv)}</td>
                    <td className={`px-3 py-2 ${BALANCE_CLASS[c.balance]}`}>
                      {c.gap === 0 ? "—" : kgp(c.gap)}
                      <span className="ml-2 text-xs">
                        {BALANCE_LABEL[c.balance]}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              name="away"
              checked={away}
              onChange={(e) => setAway(e.target.checked)}
            />
            We played at their pitch (you are the away team)
          </label>

          {preview && opponent && (
            <div className="rounded-lg border border-line bg-surface p-4 text-sm">
              <div className="flex flex-wrap gap-x-6 gap-y-1">
                <span>
                  Your CTV: <strong>{kgp(challengerCtv)}</strong>
                </span>
                <span>
                  Their CTV: <strong>{kgp(opponent.ctv)}</strong>
                </span>
                <span className={BALANCE_CLASS[preview.balance]}>
                  {preview.balanceLabel}
                </span>
              </div>
              {pettyCashLine && (
                <p className="mt-2 text-muted">{pettyCashLine}</p>
              )}
              {opponent.availablePlayers < 11 && (
                <p className="mt-2 text-muted">
                  {opponent.displayName} can field only{" "}
                  {opponent.availablePlayers} players and will need journeymen.
                </p>
              )}
            </div>
          )}

          {actionData?.errors && actionData.errors.length > 0 && (
            <ul className="list-disc rounded border border-blood/50 bg-blood/10 p-4 pl-8 text-sm text-blood-bright">
              {actionData.errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          )}

          <div className="flex gap-3">
            <button
              disabled={!opponentId}
              className="rounded bg-blood px-4 py-2 font-medium text-parchment hover:bg-blood-bright disabled:opacity-50"
            >
              Record this game
            </button>
            <Link
              to="/"
              className="rounded border border-line px-4 py-2 hover:border-gold hover:text-gold"
            >
              Cancel
            </Link>
          </div>
        </Form>
      )}
    </div>
  );
}
