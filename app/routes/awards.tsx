import { Form, Link, redirect } from "react-router";
import { eq, inArray, isNull } from "drizzle-orm";

import type { Route } from "./+types/awards";
import { requireAdmin } from "~/lib/authz/guards.server.ts";
import { getOptionalUser } from "~/lib/authz/guards.server.ts";
import { getDb } from "~/lib/db/index.ts";
import { matchEvents, matches, players, teams, users } from "~/lib/db/schema.ts";
import { awardWinners } from "~/lib/db/schema/features.ts";
import { requireFlag } from "~/lib/flags.server.ts";
import { seasonSelectOptions } from "~/lib/seasons.server.ts";
import { tallyPlayerEvents, teamsRecord, type PlayerTally } from "~/lib/stats.ts";

export function meta(_: Route.MetaArgs) {
  return [{ title: "Awards — Bloodcobbler" }];
}

interface AwardItem { category: string; label: string; value: number }

/** Live-compute the award winners for a season (empty seasonId = all-time). */
async function computeAwards(db: ReturnType<typeof getDb>, seasonId: string): Promise<AwardItem[]> {
  const matchSel = { id: matches.id, homeTeamId: matches.homeTeamId, awayTeamId: matches.awayTeamId, homeScore: matches.homeScore, awayScore: matches.awayScore, state: matches.state };
  const matchRows = seasonId
    ? await db.select(matchSel).from(matches).where(eq(matches.seasonId, seasonId))
    : await db.select(matchSel).from(matches);
  const matchIds = matchRows.map((m) => m.id);
  const [events, playerRows, teamRows, userRows] = await Promise.all([
    seasonId
      ? matchIds.length ? db.select({ playerId: matchEvents.playerId, type: matchEvents.type }).from(matchEvents).where(inArray(matchEvents.matchId, matchIds)) : Promise.resolve([])
      : db.select({ playerId: matchEvents.playerId, type: matchEvents.type }).from(matchEvents),
    db.select({ id: players.id, name: players.name, positionName: players.positionName }).from(players),
    db.select({ id: teams.id, ownerId: teams.ownerId }).from(teams),
    db.select({ id: users.id, handle: users.handle }).from(users),
  ]);
  const tally = tallyPlayerEvents(events);
  const pName = new Map(playerRows.map((p) => [p.id, p.name ?? p.positionName]));
  const bestPlayer = (key: keyof PlayerTally): AwardItem | null => {
    let best: { id: string; value: number } | null = null;
    for (const [id, t] of tally) if (t[key] > (best?.value ?? 0)) best = { id, value: t[key] };
    return best ? { category: "", label: pName.get(best.id) ?? best.id, value: best.value } : null;
  };
  const teamsByOwner = new Map<string, string[]>();
  for (const t of teamRows) teamsByOwner.set(t.ownerId, [...(teamsByOwner.get(t.ownerId) ?? []), t.id]);
  const handle = new Map(userRows.map((u) => [u.id, u.handle]));
  let bestCoach: { id: string; wins: number } | null = null;
  for (const [ownerId, ids] of teamsByOwner) {
    const rec = teamsRecord(ids, matchRows);
    if (rec.wins > (bestCoach?.wins ?? 0)) bestCoach = { id: ownerId, wins: rec.wins };
  }
  const items: AwardItem[] = [];
  const cats: [string, AwardItem | null][] = [
    ["Golden Boot (most TDs)", bestPlayer("touchdowns")],
    ["Most Brutal (most casualties)", bestPlayer("casualties")],
    ["MVP of MVPs", bestPlayer("mvps")],
    ["Coach of the Season", bestCoach ? { category: "", label: handle.get(bestCoach.id) ?? bestCoach.id, value: bestCoach.wins } : null],
  ];
  for (const [category, item] of cats) if (item) items.push({ ...item, category });
  return items;
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  await requireFlag("awards", env, db);

  const seasonId = new URL(request.url).searchParams.get("season") ?? "";
  const [seasonOptions, live, user] = await Promise.all([
    seasonSelectOptions(db),
    computeAwards(db, seasonId),
    getOptionalUser(request, env),
  ]);

  // Roll of honour: persisted winners, newest first, labelled by season.
  const persisted = await db.select().from(awardWinners);
  const seasonLabel = new Map((await seasonSelectOptions(db)).map((s) => [s.id, s.label]));
  const rollOfHonour = persisted
    .map((w) => ({ id: w.id, season: w.seasonId ? seasonLabel.get(w.seasonId) ?? "—" : "All-time", category: w.category, label: w.label, value: w.value }))
    .sort((a, b) => a.season.localeCompare(b.season) || a.category.localeCompare(b.category));

  return { seasonId, seasonOptions, live, rollOfHonour, isAdmin: user?.role === "admin" };
}

export async function action({ request, context }: Route.ActionArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  await requireFlag("awards", env, db);
  await requireAdmin(request, env);
  const form = await request.formData();
  if (String(form.get("intent")) !== "finalize") return { error: "Unknown action." };
  const seasonId = String(form.get("season") ?? "");
  const items = await computeAwards(db, seasonId);
  // Replace any prior finalize for this season with the current compute.
  await db.delete(awardWinners).where(seasonId ? eq(awardWinners.seasonId, seasonId) : isNull(awardWinners.seasonId));
  if (items.length) {
    await db.insert(awardWinners).values(items.map((i) => ({ seasonId: seasonId || null, category: i.category, label: i.label, value: i.value })));
  }
  return redirect(`/awards${seasonId ? `?season=${seasonId}` : ""}`);
}

export default function Awards({ loaderData }: Route.ComponentProps) {
  const d = loaderData;
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Link to="/" className="text-sm text-muted hover:text-gold">← Home</Link>
      <h1 className="text-2xl font-bold text-blood-bright">Awards</h1>
      {d.seasonOptions.length > 0 && (
        <Form method="get" className="flex items-center gap-2 text-sm">
          <label className="text-muted">Season</label>
          <select name="season" defaultValue={d.seasonId} className="rounded border border-line bg-surface px-2 py-1">
            <option value="">All-time</option>
            {d.seasonOptions.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
          <button className="rounded border border-line px-3 py-1 hover:border-gold hover:text-gold">Filter</button>
        </Form>
      )}

      <section>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Current standings</h2>
          {d.isAdmin && (
            <Form method="post">
              <input type="hidden" name="intent" value="finalize" />
              <input type="hidden" name="season" value={d.seasonId} />
              <button className="rounded border border-gold px-2 py-0.5 text-xs text-gold hover:bg-gold/10">
                Finalize {d.seasonId ? "season" : "all-time"} awards
              </button>
            </Form>
          )}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {d.live.length === 0 && <p className="text-sm text-muted">No data yet.</p>}
          {d.live.map((a) => (
            <div key={a.category} className="rounded-lg border border-line bg-surface p-5">
              <div className="text-sm font-semibold text-gold">{a.category}</div>
              <div className="mt-1 text-parchment">{a.label} <span className="text-muted">— {a.value}</span></div>
            </div>
          ))}
        </div>
      </section>

      {d.rollOfHonour.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">Roll of honour</h2>
          <table className="w-full text-sm">
            <tbody>
              {d.rollOfHonour.map((w) => (
                <tr key={w.id} className="border-t border-line">
                  <td className="py-1 pr-3 text-muted">{w.season}</td>
                  <td className="py-1 pr-3">{w.category}</td>
                  <td className="py-1 font-semibold text-parchment">{w.label} <span className="text-muted">({w.value})</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
