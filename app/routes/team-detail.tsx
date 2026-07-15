import { Link, data } from "react-router";
import { eq, inArray } from "drizzle-orm";

import type { Route } from "./+types/team-detail";
import { canEditTeam, canEditTeamRoster } from "~/lib/authz/authz.ts";
import { getOptionalAuthContext } from "~/lib/authz/guards.server.ts";
import { getDb } from "~/lib/db/index.ts";
import { competitions, players, teams } from "~/lib/db/schema.ts";
import { computeCtv } from "~/lib/teams.ts";
import { resolveTeamDef } from "~/lib/roster-provider.server.ts";
import { useFlag } from "~/lib/use-flags.ts";
import { isEnabled } from "~/lib/flags.ts";
import { flagOverrides } from "~/lib/flags.server.ts";
import { playerAppearances } from "~/lib/db/schema/features.ts";

export function meta({ data }: Route.MetaArgs) {
  return [
    { title: data ? `${data.displayName} — Bloodcobbler` : "Team — Bloodcobbler" },
  ];
}

function gp(n: number): string {
  return `${n.toLocaleString()} gp`;
}

export async function loader({ params, request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);

  const team = await db.query.teams.findFirst({
    where: eq(teams.id, params.id),
  });
  if (!team) throw data("Team not found.", { status: 404 });

  const [teamPlayers, comp, auth] = await Promise.all([
    db.select().from(players).where(eq(players.teamId, team.id)),
    team.competitionId
      ? db.query.competitions.findFirst({
          where: eq(competitions.id, team.competitionId),
        })
      : Promise.resolve(undefined),
    getOptionalAuthContext(request, env),
  ]);

  // matches-played per player (statEvents feature): count appearance rows.
  const statEventsOn = isEnabled(
    "statEvents",
    env as unknown as Record<string, unknown>,
    await flagOverrides(db),
  );
  const appearanceCount = new Map<string, number>();
  if (statEventsOn && teamPlayers.length) {
    const rows = await db
      .select({ playerId: playerAppearances.playerId })
      .from(playerAppearances)
      .where(inArray(playerAppearances.playerId, teamPlayers.map((p) => p.id)));
    for (const r of rows) {
      appearanceCount.set(r.playerId, (appearanceCount.get(r.playerId) ?? 0) + 1);
    }
  }

  // Resolve the roster def (vendored OR custom CMS roster) for stats + reroll cost.
  const rosterDef = await resolveTeamDef(db, team.teamDefName);
  const ctv = computeCtv(
    {
      teamDefName: team.teamDefName,
      rerolls: team.rerolls,
      assistantCoaches: team.assistantCoaches,
      cheerleaders: team.cheerleaders,
      apothecary: team.apothecary,
    },
    teamPlayers.map((p) => ({ baseCost: p.baseCost, advancements: p.advancements })),
    rosterDef?.reroll_cost,
  );

  const teamRef = { ownerId: team.ownerId, competitionId: team.competitionId };
  const canEdit = auth ? canEditTeam(auth.ctx, teamRef) : false;
  // Owner, admin, or a commissioner of the team's event may edit its roster.
  const canManageRoster = auth
    ? canEditTeamRoster(auth.ctx, teamRef, team.competitionId ? [team.competitionId] : [])
    : false;

  const roster = teamPlayers.map((p) => {
    const def = rosterDef?.players.find(
      (pp) => pp.name === p.positionName || pp.position === p.positionName,
    );
    const advSkills = p.advancements
      .filter((a) => a.kind === "skill")
      .map((a) => a.value);
    const status: string[] = [];
    if (p.dead) status.push("Dead");
    if (p.missingGames > 0) status.push(`MNG ×${p.missingGames}`);
    if (p.niggling > 0) status.push(`Niggling ×${p.niggling}`);
    for (const c of p.characteristicReductions) status.push(`−${c}`);
    return {
      id: p.id,
      name: p.name ?? p.positionName,
      position: p.positionName,
      number: p.number,
      stats: def
        ? {
            MA: String(def.stats.MA),
            ST: String(def.stats.ST),
            AG: def.stats.AG,
            PA: def.stats.PA ?? "–",
            AV: def.stats.AV,
          }
        : null,
      skills: [...(def?.skills ?? []), ...advSkills],
      spp: p.spp,
      matchesPlayed: appearanceCount.get(p.id) ?? 0,
      status: status.length ? status.join(", ") : "—",
    };
  });

  return {
    id: team.id,
    statEventsOn,
    displayName: team.displayName,
    teamDefName: team.teamDefName,
    ctv,
    treasury: team.treasury,
    rerolls: team.rerolls,
    assistantCoaches: team.assistantCoaches,
    cheerleaders: team.cheerleaders,
    apothecary: team.apothecary,
    competition: comp ? { id: comp.id, name: comp.name } : null,
    canEdit,
    canManageRoster,
    roster,
  };
}

const STAT_HEADS = ["MA", "ST", "AG", "PA", "AV"] as const;

export default function TeamDetail({ loaderData }: Route.ComponentProps) {
  const t = loaderData;
  const manageOn = useFlag("rosterManagement");
  return (
    <div className="space-y-6">
      <div>
        <Link to="/" className="text-sm text-muted hover:text-gold">
          ← Home
        </Link>
        <div className="mt-2 flex flex-wrap items-baseline gap-3">
          <h1 className="text-2xl font-bold text-blood-bright">
            {t.displayName}
          </h1>
          <span className="text-sm text-muted">{t.teamDefName}</span>
          {t.canManageRoster && (
            <span className="rounded bg-surface-2 px-2 py-0.5 text-xs text-gold">
              You can edit this roster
            </span>
          )}
          {t.canManageRoster && manageOn && (
            <Link
              to={`/teams/${t.id}/manage`}
              className="rounded border border-line px-2 py-0.5 text-xs hover:border-gold hover:text-gold"
            >
              Manage roster
            </Link>
          )}
        </div>
      </div>

      <dl className="flex flex-wrap gap-x-8 gap-y-1 text-sm text-muted">
        <div>
          <dt className="inline text-parchment/70">CTV: </dt>
          <dd className="inline font-semibold text-gold">{gp(t.ctv)}</dd>
        </div>
        <div>
          <dt className="inline text-parchment/70">Treasury: </dt>
          <dd className="inline">{gp(t.treasury)}</dd>
        </div>
        <div>
          <dt className="inline text-parchment/70">Staff: </dt>
          <dd className="inline">
            {t.rerolls} RR · {t.assistantCoaches} coaches · {t.cheerleaders}{" "}
            cheerleaders{t.apothecary ? " · apothecary" : ""}
          </dd>
        </div>
        <div>
          <dt className="inline text-parchment/70">Competition: </dt>
          <dd className="inline">
            {t.competition ? (
              <Link
                to={`/competitions/${t.competition.id}`}
                className="text-gold hover:underline"
              >
                {t.competition.name}
              </Link>
            ) : (
              "Free agent"
            )}
          </dd>
        </div>
      </dl>

      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full min-w-[640px] border-collapse text-sm">
          <thead className="bg-surface-2 text-left text-xs uppercase text-muted">
            <tr>
              <th className="px-3 py-2">#</th>
              <th className="px-3 py-2">Player</th>
              {STAT_HEADS.map((h) => (
                <th key={h} className="px-3 py-2 text-center">
                  {h}
                </th>
              ))}
              <th className="px-3 py-2">Skills</th>
              <th className="px-3 py-2 text-center">SPP</th>
              {t.statEventsOn && <th className="px-3 py-2 text-center">MP</th>}
              <th className="px-3 py-2">Status</th>
            </tr>
          </thead>
          <tbody>
            {t.roster.map((p, i) => (
              <tr
                key={p.id}
                className="border-t border-line odd:bg-surface even:bg-pitch"
              >
                <td className="px-3 py-2 text-muted">{p.number ?? i + 1}</td>
                <td className="px-3 py-2">
                  <div className="font-medium text-parchment">{p.name}</div>
                  <div className="text-xs text-muted">{p.position}</div>
                </td>
                {p.stats ? (
                  STAT_HEADS.map((h) => (
                    <td key={h} className="px-3 py-2 text-center">
                      {p.stats![h]}
                    </td>
                  ))
                ) : (
                  <td colSpan={5} className="px-3 py-2 text-center text-muted">
                    —
                  </td>
                )}
                <td className="px-3 py-2 text-xs text-muted">
                  {p.skills.length ? p.skills.join(", ") : "—"}
                </td>
                <td className="px-3 py-2 text-center">{p.spp}</td>
                {t.statEventsOn && (
                  <td className="px-3 py-2 text-center">{p.matchesPlayed}</td>
                )}
                <td className="px-3 py-2 text-xs text-muted">{p.status}</td>
              </tr>
            ))}
            {t.roster.length === 0 && (
              <tr>
                <td colSpan={9} className="px-3 py-6 text-center text-muted">
                  No players on this roster yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
