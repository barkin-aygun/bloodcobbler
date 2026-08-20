/**
 * The Sevens post-game ceremony (pure).
 *
 * Who may advance, and how a random player is picked. Kept free of I/O so the
 * selection rule is unit-testable and the route only has to do the storing.
 */
import { SEVENS_ADVANCEMENT, type SevensAdvancementRoute } from "~/lib/rules/index.ts";

/** What the ceremony needs to know about a player to consider them. */
export interface CeremonyCandidate {
  id: string;
  dead: boolean;
  departed: boolean;
  /** When their coach fired them; null while they are still on the roster. */
  firedAt: Date | null;
  /** Killed by the game currently being reported (injury result 12/DEAD). */
  killedThisGame?: boolean;
}

/**
 * Who is eligible to gain this game's skill.
 *
 * The rules require a player who took part and "did not suffer an Injury table
 * result of 12, DEAD". A player killed earlier, poached away by the Draft, or
 * fired by their coach is not on the team to advance at all.
 */
export function eligibleForCeremony<T extends CeremonyCandidate>(
  players: readonly T[],
): T[] {
  return players.filter(
    (p) => !p.dead && !p.departed && p.firedAt === null && !p.killedThisGame,
  );
}

/** The tier a route rolls on: the coach's pick takes Primary, a random one Secondary. */
export function tierForRoute(route: SevensAdvancementRoute): "primary" | "secondary" {
  return SEVENS_ADVANCEMENT[route].skillTable;
}

/** A source of randomness, injectable so the pick is deterministic under test. */
export type PickIndex = (count: number) => number;

/** Uniform pick backed by crypto — used server-side, where it is authoritative. */
export const cryptoPick: PickIndex = (count) => {
  if (count <= 0) return 0;
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0]! % count;
};

export interface Selection<T> {
  player: T;
  /** Everyone who could have been picked, for the record. */
  candidates: T[];
}

/**
 * Choose the player who advances.
 *
 * On the coach's route they name someone, and the only question is whether that
 * someone is eligible. On the random route the dice decide — and the field they
 * were drawn from is returned alongside, so the result can be audited rather
 * than taken on trust.
 */
export function selectCeremonyPlayer<T extends CeremonyCandidate>(
  players: readonly T[],
  route: SevensAdvancementRoute,
  chosenId: string | null | undefined,
  pick: PickIndex = cryptoPick,
): { selection: Selection<T> } | { error: string } {
  const candidates = eligibleForCeremony(players);
  if (candidates.length === 0) {
    return { error: "No player on this team is eligible to advance." };
  }

  if (route === "chosen_player") {
    if (!chosenId) return { error: "Pick the player who advances." };
    const player = candidates.find((p) => p.id === chosenId);
    if (!player) {
      return { error: "That player cannot advance from this game." };
    }
    return { selection: { player, candidates } };
  }

  const player = candidates[pick(candidates.length)] ?? candidates[0]!;
  return { selection: { player, candidates } };
}
