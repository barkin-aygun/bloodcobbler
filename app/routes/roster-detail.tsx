import { Link, data } from "react-router";

import type { Route } from "./+types/roster-detail";
import { getTeam } from "~/data/schema.ts";
import { getTeamTier, positionRows } from "~/lib/rosters.ts";

export function meta({ data }: Route.MetaArgs) {
  return [{ title: data ? `${data.name} — Bloodcobbler` : "Team — Bloodcobbler" }];
}

export function loader({ params }: Route.LoaderArgs) {
  const name = decodeURIComponent(params.teamName);
  const team = getTeam(name);
  if (!team) {
    throw data(`No team named "${name}".`, { status: 404 });
  }
  return {
    name: team.name,
    league: team.league ?? null,
    tier: getTeamTier(team.name),
    apothecary: team.apothecary,
    rerollCost: team.reroll_cost,
    specialRules: team.special_rules,
    rows: positionRows(team),
  };
}

const STAT_HEADS = ["MA", "ST", "AG", "PA", "AV"] as const;

export default function RosterDetail({ loaderData }: Route.ComponentProps) {
  const t = loaderData;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-baseline gap-3">
        <Link to="/rosters" className="text-sm text-muted hover:text-gold">
          ← Teams
        </Link>
        <h1 className="text-2xl font-bold text-blood-bright">{t.name}</h1>
        {t.tier !== undefined && (
          <span className="rounded bg-surface-2 px-2 py-0.5 text-xs text-gold">
            Tier {t.tier}
          </span>
        )}
      </div>

      <dl className="flex flex-wrap gap-x-8 gap-y-1 text-sm text-muted">
        {t.league && (
          <div>
            <dt className="inline text-parchment/70">League: </dt>
            <dd className="inline">{t.league}</dd>
          </div>
        )}
        <div>
          <dt className="inline text-parchment/70">Re-roll: </dt>
          <dd className="inline">{t.rerollCost.toLocaleString()} gp</dd>
        </div>
        <div>
          <dt className="inline text-parchment/70">Apothecary: </dt>
          <dd className="inline">{t.apothecary ? "allowed" : "not allowed"}</dd>
        </div>
      </dl>

      {t.specialRules.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {t.specialRules.map((r) => (
            <span
              key={r}
              className="rounded border border-line px-2 py-0.5 text-xs text-muted"
            >
              {r}
            </span>
          ))}
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full min-w-[640px] border-collapse text-sm">
          <thead className="bg-surface-2 text-left text-xs uppercase text-muted">
            <tr>
              <th className="px-3 py-2">Position</th>
              <th className="px-3 py-2">Max</th>
              <th className="px-3 py-2">Cost</th>
              {STAT_HEADS.map((h) => (
                <th key={h} className="px-3 py-2 text-center">
                  {h}
                </th>
              ))}
              <th className="px-3 py-2">Starting skills</th>
            </tr>
          </thead>
          <tbody>
            {t.rows.map((r) => (
              <tr
                key={r.name}
                className="border-t border-line odd:bg-surface even:bg-pitch"
              >
                <td className="px-3 py-2">
                  <div className="font-medium text-parchment">{r.position}</div>
                  <div className="text-xs text-muted">{r.name}</div>
                </td>
                <td className="px-3 py-2">
                  {r.qtyMin > 0 ? `${r.qtyMin}–` : "0–"}
                  {r.qtyMax}
                </td>
                <td className="px-3 py-2">{r.cost.toLocaleString()}</td>
                <td className="px-3 py-2 text-center">{r.MA}</td>
                <td className="px-3 py-2 text-center">{r.ST}</td>
                <td className="px-3 py-2 text-center">{r.AG}</td>
                <td className="px-3 py-2 text-center">{r.PA}</td>
                <td className="px-3 py-2 text-center">{r.AV}</td>
                <td className="px-3 py-2 text-xs text-muted">
                  {r.skills.length ? r.skills.join(", ") : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
