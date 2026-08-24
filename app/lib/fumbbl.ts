/**
 * Importing a real FUMBBL team into the eternal league (pure).
 *
 * Hand-invented dev data gives every team the same shape, which hides exactly
 * the problems a league manager has to handle: lopsided position counts, a
 * lineman with two skills and a star with none, niggles, stat busts. So the demo
 * seed replays eight real squads exported from FUMBBL's public API instead.
 *
 * The import deliberately goes through `buildRegistration` — the same path a
 * coach uses to register an already-developed team — so the seed cannot create
 * anything a human could not, and any rule it would violate surfaces as an error
 * rather than as bad data in the database.
 *
 * Three things need translating between FUMBBL and our BB2025 reference data:
 *
 *  1. **Position names.** FUMBBL appends the role ("Bull Centaur Blitzer") where
 *     our data names the type ("Bull Centaur"), or drops the qualifier entirely
 *     ("Blitzer", "Assassin"). `matchPosition` resolves both directions.
 *  2. **Skills.** FUMBBL lists ONLY the skills a player earned (starting skills
 *     are implied by the position), which is exactly what an advancement is.
 *     Spelling differs occasionally ("Side Step" vs "Sidestep").
 *  3. **Injuries.** A compact code string ("n", "-av", "-ma,m").
 *
 * ## Edition differences are real, and are reconciled rather than hidden
 *
 * FUMBBL runs **BB2020**; this app is **BB2025 (Season 3)**, which tightened
 * several positional limits — Skaven Gutter Runners went 0-4 → 0-2, and Wood Elf
 * Catchers, Nurgle Pestigors, Dark Elf Blitzers and Ghoul Runners likewise
 * (verified against mordorbihan.fr, the source this repo's other BB2025
 * corrections were checked against). So a perfectly legal BB2020 squad can be an
 * illegal BB2025 one.
 *
 * `toRegistration` therefore releases the least-developed players in any
 * over-quota position and, if that drops the squad under eleven, signs linemen to
 * make up the numbers — exactly what a coach bringing an old team into a BB2025
 * league would have to do. Every such change is reported in `adjustments` so the
 * seed can print it rather than quietly altering someone's roster.
 *
 * SPP costs also differ between the editions, so a player's imported career SPP
 * is close to but not identical to their FUMBBL total. Their *skills* are exact;
 * the SPP is re-derived from our own cost tables so the roster stays internally
 * consistent.
 */
import {
  SKILLS,
  SKILL_CATEGORY_BY_CODE,
  type RosterPlayer,
  type TeamDefinition,
} from "~/data/schema.ts";
import type { DeclaredPlayer, RegistrationInput } from "~/lib/registration.ts";
import type { AdvancementType, Characteristic } from "~/lib/rules/index.ts";

// --- The vendored shape (a trimmed FUMBBL /api/team/get response) ------------

export interface FumbblPlayer {
  number: number;
  name: string;
  position: string;
  /** Skills the player EARNED — starting skills are not listed. */
  skills: string[];
  /** Compact injury code, e.g. "" | "n" | "-av" | "-ma,m". */
  injuries: string;
  spp: number;
  spentSpp: number;
  games: number;
}

export interface FumbblTeam {
  id: number;
  name: string;
  roster: { name: string };
  coach?: { name: string };
  treasury: number;
  rerolls: number;
  /** "Yes" / "No" — FUMBBL reports this as a string. */
  apothecary: string;
  cheerleaders: number;
  assistantCoaches: number;
  fanFactor: number;
  currentTeamValue?: number;
  players: FumbblPlayer[];
}

// --- Skills -----------------------------------------------------------------

/** Collapse case, spaces and hyphens so "Side Step" finds "Sidestep". */
function skillKey(name: string): string {
  return name.toLowerCase().replace(/[\s-]+/g, "");
}

const SKILL_BY_KEY = new Map(Object.keys(SKILLS).map((n) => [skillKey(n), n]));

/** The canonical BB2025 skill name for a FUMBBL spelling, or null. */
export function normalizeSkill(name: string): string | null {
  return SKILL_BY_KEY.get(skillKey(name)) ?? null;
}

function categoryNames(codes: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const c of codes) {
    const n = SKILL_CATEGORY_BY_CODE[c as keyof typeof SKILL_CATEGORY_BY_CODE];
    if (n) out.add(n);
  }
  return out;
}

/**
 * Whether a skill was a primary or secondary pick for this position. Anything
 * outside both category lists is treated as secondary — the costlier
 * assumption, so an import never understates what a player paid.
 */
export function skillTierFor(pos: RosterPlayer, skill: string): "primary" | "secondary" {
  const category = SKILLS[skill]?.category;
  if (category && categoryNames(pos.primary).has(category)) return "primary";
  return "secondary";
}

// --- Positions --------------------------------------------------------------

/** Role words FUMBBL appends to a player type; also the labels our data uses. */
const ROLE_WORDS = new Set([
  "lineman",
  "blocker",
  "blitzer",
  "thrower",
  "runner",
  "catcher",
  "guard",
]);

function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    // FUMBBL genders some roles; our reference data does not.
    .replace(/\blinewoman\b/g, "lineman")
    .replace(/\s+/g, " ")
    .trim();
}

function overlap(a: string, b: string): number {
  const bt = new Set(b.split(" "));
  return a.split(" ").filter((w) => bt.has(w)).length;
}

/**
 * Resolve a FUMBBL position string to one of the team definition's positions.
 *
 * Tried in order: an exact match on our type name or role label; the name with
 * its trailing role word stripped ("Bull Centaur Blitzer" → "Bull Centaur"); the
 * trailing role word as a label ("Anointed Blitzer" → the team's Blitzer); and
 * finally the best word overlap ("Assassin" → "Dark Elf Assassin"). Where a
 * label is ambiguous — Dark Elf rosters two kinds of Blitzer — the candidate
 * sharing the most words with the original wins.
 */
export function matchPosition(
  def: TeamDefinition,
  rawPosition: string,
): RosterPlayer | null {
  const n = norm(rawPosition);
  if (!n) return null;

  const exact = def.players.find(
    (p) => norm(p.name) === n || norm(p.position) === n,
  );
  if (exact) return exact;

  const words = n.split(" ");
  const last = words[words.length - 1]!;
  const head = words.slice(0, -1).join(" ");

  if (head) {
    const byHead = def.players.find((p) => norm(p.name) === head);
    if (byHead) return byHead;
  }

  if (ROLE_WORDS.has(last)) {
    const byRole = def.players.filter((p) => norm(p.position) === last);
    if (byRole.length === 1) return byRole[0]!;
    if (byRole.length > 1) {
      return [...byRole].sort(
        (a, b) => overlap(n, norm(b.name)) - overlap(n, norm(a.name)),
      )[0]!;
    }
  }

  const scored = def.players
    .map((p) => ({ p, score: overlap(n, norm(p.name)) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
  return scored[0]?.p ?? null;
}

// --- Injuries ---------------------------------------------------------------

const CHARACTERISTICS: Characteristic[] = ["MA", "ST", "AG", "PA", "AV"];

export interface ParsedInjuries {
  niggling: number;
  missingGames: number;
  characteristicReductions: Characteristic[];
  dead: boolean;
}

/** Parse FUMBBL's compact injury code, e.g. `"-ma,m"` → −1 MA and miss a game. */
export function parseInjuries(code: string): ParsedInjuries {
  const out: ParsedInjuries = {
    niggling: 0,
    missingGames: 0,
    characteristicReductions: [],
    dead: false,
  };
  for (const raw of (code ?? "").split(",")) {
    const part = raw.trim().toLowerCase();
    if (!part) continue;
    if (part === "n") out.niggling += 1;
    else if (part === "m") out.missingGames = 1;
    else if (part === "d") out.dead = true;
    else if (part.startsWith("-")) {
      const stat = part.slice(1).toUpperCase() as Characteristic;
      if (CHARACTERISTICS.includes(stat)) out.characteristicReductions.push(stat);
    }
  }
  return out;
}

// --- Conversion -------------------------------------------------------------

export interface ConvertedTeam {
  displayName: string;
  teamDefName: string;
  /** The FUMBBL coach the squad was exported from (provenance, not a user). */
  sourceCoach: string | null;
  sourceId: number;
  registration: RegistrationInput;
  /** Positions that could not be resolved — empty when the mapping is complete. */
  unresolved: string[];
  /** Human-readable notes on anything BB2025 forced us to change. */
  adjustments: string[];
}

/** How developed a player is — the tiebreak when a position must lose someone. */
function developmentOf(p: DeclaredPlayer): number {
  return (p.advancements?.length ?? 0) * 1000 + (p.bankedSpp ?? 0);
}

/**
 * Bring a BB2020 squad within BB2025's positional limits: release the least
 * developed players in any over-quota position, then sign linemen if that left
 * fewer than eleven. Returns the legal squad plus notes on what changed.
 */
function reconcileToEdition(
  players: DeclaredPlayer[],
  def: TeamDefinition,
): { players: DeclaredPlayer[]; adjustments: string[] } {
  const adjustments: string[] = [];
  const byPosition = new Map<string, DeclaredPlayer[]>();
  for (const p of players) {
    const list = byPosition.get(p.positionName);
    if (list) list.push(p);
    else byPosition.set(p.positionName, [p]);
  }

  const kept: DeclaredPlayer[] = [];
  for (const [positionName, group] of byPosition) {
    const max =
      def.players.find((d) => d.name === positionName)?.qty_max ?? group.length;
    if (group.length <= max) {
      kept.push(...group);
      continue;
    }
    const ordered = [...group].sort((a, b) => developmentOf(b) - developmentOf(a));
    kept.push(...ordered.slice(0, max));
    const released = ordered.slice(max);
    adjustments.push(
      `BB2025 allows ${max} × ${positionName} (BB2020 allowed ${group.length}); released ${released
        .map((p) => p.name ?? "unnamed")
        .join(", ")}.`,
    );
  }

  // Keep the original roster order so shirt numbers still read sensibly.
  const order = new Map(players.map((p, i) => [p, i]));
  kept.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));

  const lineman =
    def.players.find((p) => p.position === "Lineman") ?? def.players[0];
  let signed = 0;
  const used = new Set(kept.map((p) => p.number).filter((n): n is number => n != null));
  while (kept.length < MIN_SQUAD && lineman) {
    let n = 1;
    while (used.has(n)) n++;
    used.add(n);
    kept.push({
      positionName: lineman.name,
      name: null,
      number: n,
      advancements: [],
      bankedSpp: 0,
      niggling: 0,
      missingGames: 0,
      characteristicReductions: [],
    });
    signed++;
  }
  if (signed > 0) {
    adjustments.push(
      `Signed ${signed} rookie ${lineman!.name}${signed > 1 ? "s" : ""} to reach the ${MIN_SQUAD}-player minimum.`,
    );
  }

  return { players: kept, adjustments };
}

/** A team must field eleven; mirrors MIN_PLAYERS in the rules engine. */
const MIN_SQUAD = 11;

/**
 * Convert a vendored FUMBBL team into the input `buildRegistration` expects.
 * Dead players are dropped: they are history on FUMBBL, not part of the squad
 * being registered.
 */
export function toRegistration(
  team: FumbblTeam,
  def: TeamDefinition,
): ConvertedTeam {
  const unresolved: string[] = [];
  const players: DeclaredPlayer[] = [];

  for (const p of team.players) {
    const pos = matchPosition(def, p.position);
    if (!pos) {
      unresolved.push(p.position);
      continue;
    }
    const injuries = parseInjuries(p.injuries);
    if (injuries.dead) continue;

    const advancements = p.skills.flatMap((raw) => {
      const skill = normalizeSkill(raw);
      if (!skill) {
        unresolved.push(`skill:${raw}`);
        return [];
      }
      const type: AdvancementType =
        skillTierFor(pos, skill) === "primary" ? "chosen_primary" : "chosen_secondary";
      return [{ type, value: skill }];
    });

    // FUMBBL's `spp` is career total and `spentSpp` what went on skills, so the
    // difference is what the player still has banked. buildRegistration re-derives
    // the spend from the advancements, keeping the roster internally consistent.
    const banked = Math.max(0, p.spp - p.spentSpp);

    players.push({
      positionName: pos.name,
      name: p.name.trim() || null,
      number: p.number,
      advancements,
      bankedSpp: banked,
      niggling: injuries.niggling,
      missingGames: injuries.missingGames,
      characteristicReductions: injuries.characteristicReductions,
    });
  }

  const reconciled = reconcileToEdition(players, def);

  return {
    displayName: team.name,
    teamDefName: def.name,
    sourceCoach: team.coach?.name ?? null,
    sourceId: team.id,
    unresolved,
    adjustments: reconciled.adjustments,
    registration: {
      players: reconciled.players,
      equipment: {
        rerolls: team.rerolls,
        assistantCoaches: team.assistantCoaches,
        cheerleaders: team.cheerleaders,
        // Some rosters cannot take one; the definition wins over the export.
        apothecary: team.apothecary === "Yes" && def.apothecary,
        dedicatedFans: Math.min(6, Math.max(1, team.fanFactor)),
      },
      treasury: team.treasury,
      // Dedicated Fans replaced Fan Factor and is capped at 6.
      dedicatedFans: Math.min(6, Math.max(1, team.fanFactor)),
    },
  };
}
