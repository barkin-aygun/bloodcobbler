import { Link } from "react-router";

import type { Route } from "./+types/rosters";
import { listTeamSummaries } from "~/lib/rosters.ts";

export function meta(_: Route.MetaArgs) {
  return [{ title: "Teams — Bloodcobbler" }];
}

// Public: reads the vendored BB2025 reference data (no auth, no DB).
export function loader() {
  return { teams: listTeamSummaries() };
}

const TIER_LABEL: Record<number, string> = {
  1: "Tier 1",
  2: "Tier 2",
  3: "Tier 3",
  4: "Tier 4",
};

export default function Rosters({ loaderData }: Route.ComponentProps) {
  const { teams } = loaderData;
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-blood-bright">Teams</h1>
        <p className="text-sm text-muted">
          All {teams.length} Blood Bowl 2025 team rosters. Tap a team for
          positions, stats, and starting skills.
        </p>
      </div>

      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {teams.map((t) => (
          <li key={t.name}>
            <Link
              to={`/rosters/${encodeURIComponent(t.name)}`}
              className="block h-full rounded-lg border border-line bg-surface p-4 hover:border-gold"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-parchment">{t.name}</span>
                {t.tier !== undefined && (
                  <span className="rounded bg-surface-2 px-2 py-0.5 text-xs text-gold">
                    {TIER_LABEL[t.tier]}
                  </span>
                )}
              </div>
              <div className="mt-2 text-xs text-muted">
                {t.positionCount} positions · re-roll{" "}
                {t.rerollCost.toLocaleString()} gp
                {t.apothecary ? " · apothecary" : ""}
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
