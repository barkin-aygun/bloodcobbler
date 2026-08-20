import { Form, Link, redirect } from "react-router";
import { isNull } from "drizzle-orm";

import type { Route } from "./+types/awards";
import { requireAdmin } from "~/lib/authz/guards.server.ts";
import { getOptionalUser } from "~/lib/authz/guards.server.ts";
import { ConfirmButton } from "~/components/confirm-button.tsx";
import { getDb } from "~/lib/db/index.ts";
import { insertGroups, type Stmt } from "~/lib/db/bulk.ts";
import { playerLabel } from "~/lib/players.ts";
import { matchEvents, matches, players, teams, users } from "~/lib/db/schema.ts";
import { awardWinners } from "~/lib/db/schema/features.ts";
import { requireFlag } from "~/lib/flags.server.ts";
import { tallyPlayerEvents, teamsRecord, type PlayerTally } from "~/lib/stats.ts";

export function meta(_: Route.MetaArgs) {
  return [{ title: "Awards — BB Leagues" }];
}

interface AwardItem { category: string; label: string; value: number }

/**
 * Live-compute the current record holders. The league never ends and has no
 * seasons, so awards are always all-time: they name whoever leads right now,
 * and an admin can freeze that into the roll of honour.
 */
async function computeAwards(db: ReturnType<typeof getDb>): Promise<AwardItem[]> {
  const matchSel = { id: matches.id, homeTeamId: matches.homeTeamId, awayTeamId: matches.awayTeamId, homeScore: matches.homeScore, awayScore: matches.awayScore, state: matches.state };
  const matchRows = await db.select(matchSel).from(matches);
  const [events, playerRows, teamRows, userRows] = await Promise.all([
    db.select({ playerId: matchEvents.playerId, type: matchEvents.type }).from(matchEvents),
    db.select({ id: players.id, name: players.name, number: players.number, positionName: players.positionName }).from(players),
    db.select({ id: teams.id, ownerId: teams.ownerId }).from(teams),
    db.select({ id: users.id, handle: users.handle }).from(users),
  ]);
  const tally = tallyPlayerEvents(events);
  const pName = new Map(playerRows.map((p) => [p.id, playerLabel(p)]));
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
    ["Winningest Coach", bestCoach ? { category: "", label: handle.get(bestCoach.id) ?? bestCoach.id, value: bestCoach.wins } : null],
  ];
  for (const [category, item] of cats) if (item) items.push({ ...item, category });
  return items;
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  await requireFlag("awards", env, db);

  const [live, user, persisted] = await Promise.all([
    computeAwards(db),
    getOptionalUser(request, env),
    db.select().from(awardWinners),
  ]);

  // Roll of honour: previously frozen record holders.
  const rollOfHonour = persisted
    .map((w) => ({ id: w.id, category: w.category, label: w.label, value: w.value }))
    .sort((a, b) => a.category.localeCompare(b.category));

  return { live, rollOfHonour, isAdmin: user?.role === "admin" };
}

export async function action({ request, context }: Route.ActionArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  await requireFlag("awards", env, db);
  await requireAdmin(request, env);
  const form = await request.formData();
  if (String(form.get("intent")) !== "finalize") return { error: "Unknown action." };
  const items = await computeAwards(db);
  // Replace the previously frozen roll of honour with the current record holders.
  await db.delete(awardWinners).where(isNull(awardWinners.seasonId));
  // Split across statements to stay under D1's bound-parameter cap; the roll of
  // honour grows a category at a time and would otherwise fail on a long one.
  const groups = insertGroups(
    awardWinners,
    items.map((i) => ({ seasonId: null, category: i.category, label: i.label, value: i.value })),
  );
  if (groups.length) {
    const stmts: Stmt[] = groups.map((g) => db.insert(awardWinners).values(g));
    await db.batch(stmts as [Stmt, ...Stmt[]]);
  }
  return redirect("/awards");
}

export default function Awards({ loaderData }: Route.ComponentProps) {
  const d = loaderData;
  return (
    <div className="space-y-6">
      <Link to="/" className="text-sm text-muted hover:text-gold">← Home</Link>
      <h1 className="text-2xl font-bold text-blood-bright">Awards</h1>

      <section>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Current record holders</h2>
          {d.isAdmin && (
            <Form method="post">
              <input type="hidden" name="intent" value="finalize" />
              <ConfirmButton
                label="Freeze into the roll of honour"
                className="rounded border border-gold px-2 py-0.5 text-xs text-gold hover:bg-gold/10"
                title="Freeze the current record holders?"
                body="This replaces whatever is already on the roll of honour with today's leaders. The previous entries are not kept."
                confirmLabel="Freeze them in"
              />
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
