/**
 * Commissioner-edit cascade policy (pure).
 *
 * Editing a COMMITTED game can corrupt later development if we blindly reverse it.
 * Policy (gated by the `editCascade` flag):
 *  - If the edited game is the LATEST developed game for everyone involved, do a
 *    clean reverse-and-reapply (the default path in commit.server.ts).
 *  - Otherwise GRANDFATHER: keep already-earned advancements, apply only the SPP
 *    DIFFERENCE (new − old) as a forward correction, and flag any player who is
 *    now "over-budget" (advancement SPP spent exceeds their SPP).
 *  - Editing a game that killed a player needs an EXTRA confirmation.
 */
import type { CommitPlan } from "~/lib/postgame/report.ts";

export type EditStrategy = "reverse" | "grandfather";

/** Choose the strategy. Flag off ⇒ always the legacy clean reverse. */
export function editStrategy(
  isLatestGame: boolean,
  cascadeEnabled: boolean,
): EditStrategy {
  if (!cascadeEnabled) return "reverse";
  return isLatestGame ? "reverse" : "grandfather";
}

/** Per-player SPP correction under grandfathering: new SPP earned − old. */
export function grandfatherSppDeltas(
  prior: CommitPlan,
  next: CommitPlan,
): Map<string, number> {
  const priorBy = new Map(prior.playerUpdates.map((u) => [u.playerId, u.sppGained]));
  const nextBy = new Map(next.playerUpdates.map((u) => [u.playerId, u.sppGained]));
  const deltas = new Map<string, number>();
  for (const id of new Set([...priorBy.keys(), ...nextBy.keys()])) {
    const d = (nextBy.get(id) ?? 0) - (priorBy.get(id) ?? 0);
    if (d !== 0) deltas.set(id, d);
  }
  return deltas;
}

/** Players killed by the prior plan (editing needs extra confirmation). */
export function priorKilledPlayerIds(prior: CommitPlan): string[] {
  return prior.playerUpdates.filter((u) => u.dead).map((u) => u.playerId);
}

/** A player is over-budget when advancement SPP spent exceeds their SPP. */
export function isOverBudget(
  spp: number,
  advancements: { sppCost: number }[],
): boolean {
  const spent = advancements.reduce((s, a) => s + a.sppCost, 0);
  return spent > spp;
}
