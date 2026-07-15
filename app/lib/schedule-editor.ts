/**
 * Schedule grouping (pure): organize fixtures into rounds/weeks and compute the
 * teams on a bye each round (teams entered but not playing that round).
 */
export interface FixtureRef {
  round: number | null;
  homeTeamId: string;
  awayTeamId: string;
}

export interface RoundGroup<F extends FixtureRef> {
  round: number | null;
  fixtures: F[];
  byeTeamIds: string[];
}

export function scheduleByRound<F extends FixtureRef>(
  fixtures: F[],
  allTeamIds: string[],
): RoundGroup<F>[] {
  const byRound = new Map<number | null, F[]>();
  for (const f of fixtures) {
    const key = f.round ?? null;
    const list = byRound.get(key) ?? [];
    list.push(f);
    byRound.set(key, list);
  }
  const rounds = [...byRound.keys()].sort((a, b) => {
    if (a === null) return 1;
    if (b === null) return -1;
    return a - b;
  });
  return rounds.map((round) => {
    const list = byRound.get(round)!;
    const playing = new Set<string>();
    for (const f of list) {
      playing.add(f.homeTeamId);
      playing.add(f.awayTeamId);
    }
    return {
      round,
      fixtures: list,
      byeTeamIds: round === null ? [] : allTeamIds.filter((id) => !playing.has(id)),
    };
  });
}
