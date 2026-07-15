/**
 * Season selector options (across competitions) for stats/awards filters.
 * Labeled "Competition — Season". Empty when the seasons feature is unused.
 */
import { eq } from "drizzle-orm";

import type { Db } from "~/lib/db/index.ts";
import { competitions } from "~/lib/db/schema.ts";
import { seasons } from "~/lib/db/schema/features.ts";

export interface SeasonOption {
  id: string;
  label: string;
}

export async function seasonSelectOptions(db: Db): Promise<SeasonOption[]> {
  const rows = await db
    .select({ id: seasons.id, name: seasons.name, comp: competitions.name })
    .from(seasons)
    .innerJoin(competitions, eq(seasons.competitionId, competitions.id));
  return rows
    .map((r) => ({ id: r.id, label: `${r.comp} — ${r.name}` }))
    .sort((a, b) => a.label.localeCompare(b.label));
}
