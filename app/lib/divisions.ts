/**
 * Division grouping (pure). Groups teams by their assigned division (sorted),
 * with an "unassigned" bucket last.
 */
export interface DivisionRef {
  id: string;
  name: string;
  sortOrder: number;
}

export interface DivisionGroup<T> {
  division: DivisionRef | null;
  teams: T[];
}

export function groupByDivision<T extends { divisionId: string | null }>(
  teams: T[],
  divisions: DivisionRef[],
): DivisionGroup<T>[] {
  const sorted = [...divisions].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
  );
  const groups: DivisionGroup<T>[] = sorted.map((d) => ({
    division: d,
    teams: teams.filter((t) => t.divisionId === d.id),
  }));
  const unassigned = teams.filter((t) => !t.divisionId);
  if (unassigned.length) groups.push({ division: null, teams: unassigned });
  return groups;
}
