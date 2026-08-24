/**
 * Registering an already-developed team (pure).
 *
 * A fresh draft spends a fixed 1M budget; the eternal league also lets a coach
 * register a team at whatever progression they already play at — a squad with
 * skills, stat increases, niggles and a treasury. There is deliberately NO gold
 * budget on registration: those advancements were *earned* over a career, not
 * bought, and CTV is what the league compares teams by, so the honest thing is
 * to let the coach declare the squad and report the CTV that falls out of it.
 *
 * What IS enforced is internal consistency, so a registered team obeys the same
 * invariants as one grown in-app:
 *
 *  - roster legality (squad size, per-position maxima, re-roll cap, apothecary);
 *  - every declared skill must be one the position could actually have taken,
 *    and no player may take the same skill twice;
 *  - career SPP is DERIVED as the sum of what the advancements cost, plus any
 *    unspent SPP declared — never entered directly. That keeps the engine's
 *    invariant (career SPP >= SPP spent on advancements) true by construction.
 */
import { buildAdvancement } from "~/lib/postgame/report.ts";
import { duplicateNumbers } from "~/lib/players.ts";
import {
  isSkillType,
  rulesetFor,
  skillTierOf,
  teamValue,
  validateRoster,
  type Advancement,
  type AdvancementType,
  type Characteristic,
  type DraftEquipment,
  type DraftSelection,
  type TeamDef,
  type TeamStyle,
} from "~/lib/rules/index.ts";

/** An advancement the coach says the player already has. */
export interface DeclaredAdvancement {
  type: AdvancementType;
  /** Skill name, or the characteristic ("MA"/"ST"/"AG"/"PA"/"AV"). */
  value: string;
}

/** One player on a registered squad, as declared by their coach. */
export interface DeclaredPlayer {
  positionName: string;
  name?: string | null;
  number?: number | null;
  advancements?: DeclaredAdvancement[];
  /** SPP earned but not yet spent. Added on top of the derived spend. */
  bankedSpp?: number;
  /** Niggling injuries carried in (each adds +1 to future injury rolls). */
  niggling?: number;
  /** Games the player must still sit out. */
  missingGames?: number;
  /** One entry per −1 Lasting-Injury reduction already suffered. */
  characteristicReductions?: Characteristic[];
}

export interface RegistrationInput {
  players: DeclaredPlayer[];
  equipment: DraftEquipment;
  /** Gold in the bank at registration. */
  treasury: number;
  /** Dedicated Fans, 1..6. */
  dedicatedFans: number;
  /**
   * Which game the squad plays. Decides the roster limits it is checked
   * against (squad size, the Sevens non-Lineman cap, the re-roll cap) and the
   * prices its CTV is totted up at. Defaults to eleven-a-side.
   */
  style?: TeamStyle;
}

/** A player ready to persist (mirrors the `players` table columns). */
export interface RegisteredPlayer {
  positionName: string;
  name: string | null;
  number: number | null;
  baseCost: number;
  spp: number;
  advancements: Advancement[];
  niggling: number;
  missingGames: number;
  characteristicReductions: Characteristic[];
}

export interface RegistrationResult {
  ok: boolean;
  errors: string[];
  players: RegisteredPlayer[];
  /** CTV of the declared squad — the league's comparison number. */
  ctv: number;
  /** Career SPP across the whole squad: a rough measure of the team's age. */
  totalSpp: number;
  /** Total SPP still unspent across the squad. */
  bankedSpp: number;
}

/**
 * What a registered squad should start with in the bank, or null when no
 * budget applies to it.
 *
 * Registration is for a squad that already exists, so its treasury is whatever
 * its coach says. But a squad that has earned NOTHING — no advancements, no
 * banked SPP, so `totalSpp` is 0 — is not a veteran team at all: it is a fresh
 * draft that came through this door instead of /teams/new. Drafting it would
 * have banked every gp left under the style's budget, so registering it hands
 * back the same number rather than silently starting the coach at zero.
 *
 * A squad with any earned progress gets null: its gold was spent over a career
 * the league did not witness, and inventing a budget for it would hand out
 * treasury nobody played for.
 *
 * Advisory only — the caller is free to let the coach type over it, because a
 * registered squad is a declaration either way.
 */
export function startingTreasury(
  squad: { ctv: number; totalSpp: number },
  style: TeamStyle = "elevens",
): number | null {
  if (squad.totalSpp > 0) return null;
  return Math.max(0, rulesetFor(style).draftBudget - squad.ctv);
}

/**
 * Skills a position may legally take for a given tier. The caller supplies this
 * (it needs the reference data, which this module stays free of); when omitted,
 * skill names are not checked against the position's categories.
 */
export type SkillLookup = (
  positionName: string,
  tier: "primary" | "secondary",
) => string[];

export interface RegistrationOptions {
  skillsFor?: SkillLookup;
}

const MIN_DEDICATED_FANS = 1;

function findPosition(team: TeamDef, key: string) {
  return team.players.find((p) => p.position === key || p.name === key);
}

/** Group declared players into the per-position counts `validateRoster` wants. */
function toSelections(players: DeclaredPlayer[]): DraftSelection[] {
  const counts = new Map<string, number>();
  for (const p of players) {
    counts.set(p.positionName, (counts.get(p.positionName) ?? 0) + 1);
  }
  return [...counts.entries()].map(([positionName, count]) => ({
    positionName,
    count,
  }));
}

/**
 * Validate and build a registered team. Returns the players ready to insert
 * plus the CTV the squad enters the league at.
 */
export function buildRegistration(
  team: TeamDef,
  input: RegistrationInput,
  opts: RegistrationOptions = {},
): RegistrationResult {
  const errors: string[] = [];
  const ruleset = rulesetFor(input.style);

  // Squad size, position maxima, non-Lineman cap, re-roll cap, apothecary.
  // The squad's Dedicated Fans ride along in the equipment so the style's fan
  // cap (6 at eleven-a-side, 5 at Sevens) is enforced by the same ruleset.
  const legality = validateRoster(
    team,
    toSelections(input.players),
    { ...input.equipment, dedicatedFans: input.dedicatedFans },
    ruleset,
  );
  errors.push(...legality.errors);

  if (!Number.isInteger(input.treasury) || input.treasury < 0) {
    errors.push("Treasury must be zero or more gold.");
  }
  if (
    !Number.isInteger(input.dedicatedFans) ||
    input.dedicatedFans < MIN_DEDICATED_FANS ||
    input.dedicatedFans > ruleset.maxDedicatedFans
  ) {
    errors.push(
      `Dedicated Fans must be between ${MIN_DEDICATED_FANS} and ${ruleset.maxDedicatedFans}.`,
    );
  }

  // Two players cannot wear the same shirt — and since the number is shown
  // beside the name everywhere, a clash would make them indistinguishable.
  for (const n of duplicateNumbers(input.players.map((p) => p.number))) {
    errors.push(`More than one player is wearing #${n}.`);
  }

  const built: RegisteredPlayer[] = [];
  let totalSpp = 0;
  let bankedTotal = 0;

  input.players.forEach((declared, i) => {
    const pos = findPosition(team, declared.positionName);
    const who = declared.name?.trim() || `Player ${i + 1}`;
    if (!pos) {
      errors.push(`${who}: ${team.name} has no player type "${declared.positionName}".`);
      return;
    }

    const advancements: Advancement[] = [];
    const takenSkills = new Set<string>();
    let spent = 0;

    (declared.advancements ?? []).forEach((adv, idx) => {
      const advNumber = idx + 1;
      if (isSkillType(adv.type)) {
        if (takenSkills.has(adv.value)) {
          errors.push(`${who}: has "${adv.value}" twice.`);
          return;
        }
        const allowed = opts.skillsFor?.(declared.positionName, skillTierOf(adv.type));
        if (allowed && !allowed.includes(adv.value)) {
          errors.push(
            `${who}: "${adv.value}" is not a ${skillTierOf(adv.type)} skill a ${pos.position} can take.`,
          );
          return;
        }
        takenSkills.add(adv.value);
      }
      // A registered advancement is declared history, not a purchase, so career
      // SPP is derived from it rather than checked against a balance.
      const result = buildAdvancement(
        adv.type,
        adv.value,
        advNumber,
        Number.MAX_SAFE_INTEGER,
      );
      if ("error" in result) {
        errors.push(`${who}: ${result.error}`);
        return;
      }
      advancements.push(result.advancement);
      spent += result.advancement.sppCost;
    });

    const banked = declared.bankedSpp ?? 0;
    if (!Number.isInteger(banked) || banked < 0) {
      errors.push(`${who}: unspent SPP must be zero or more.`);
    }
    const niggling = declared.niggling ?? 0;
    if (!Number.isInteger(niggling) || niggling < 0) {
      errors.push(`${who}: niggling injuries must be zero or more.`);
    }
    const missingGames = declared.missingGames ?? 0;
    if (!Number.isInteger(missingGames) || missingGames < 0) {
      errors.push(`${who}: missed games must be zero or more.`);
    }

    const spp = spent + Math.max(0, banked);
    totalSpp += spp;
    bankedTotal += Math.max(0, banked);

    built.push({
      positionName: pos.name,
      name: declared.name?.trim() || null,
      number: declared.number ?? null,
      baseCost: pos.cost,
      spp,
      advancements,
      niggling: Math.max(0, niggling),
      missingGames: Math.max(0, missingGames),
      characteristicReductions: declared.characteristicReductions ?? [],
    });
  });

  const ctv = teamValue(
    built.map((p) => ({ baseCost: p.baseCost, advancements: p.advancements })),
    {
      rerolls: input.equipment.rerolls,
      rerollCost: team.rerollCost,
      assistantCoaches: input.equipment.assistantCoaches,
      cheerleaders: input.equipment.cheerleaders,
      apothecary: input.equipment.apothecary,
    },
    ruleset,
  );

  return {
    ok: errors.length === 0,
    errors,
    players: built,
    ctv,
    totalSpp,
    bankedSpp: bankedTotal,
  };
}
