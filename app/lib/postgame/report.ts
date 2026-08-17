/**
 * Post-game report → roster deltas, computed by the rules engine.
 *
 * This is the authoritative, PURE core of the confirm-to-commit flow. The client
 * sends RAW facts (touchdowns/casualty dice), never computed SPP; this module
 * runs them through the engine to produce the exact changes that `commit` applies
 * to both rosters in one transaction. Being pure, it powers both the live wizard
 * preview (client) and the authoritative commit (server), and is unit-tested.
 *
 * BB2025 sequence modelled: SPP from events (+ flat-4 MVP) → injuries from the
 * D16 casualty / D6 lasting-injury tables → winnings to treasury. A game only
 * EARNS SPP; players SPEND it later in roster management (see buildAdvancement),
 * so a game commit plan never contains advancements.
 */
import { MATCH_EVENT_TYPES } from "~/lib/db/events.ts";
import type { StatEventType } from "~/lib/stat-events.ts";
import {
  CASUALTY_EFFECTS,
  CHARACTERISTIC_VALUE,
  SEVENS_ADVANCEMENTS_PER_GAME,
  SEVENS_DRAFT,
  casualtyResult,
  draftExposure,
  isEliteSkill,
  isSkillType,
  lastingInjury,
  rulesetFor,
  skillTierOf,
  skillValueGp,
  sppCost,
  sppForEvents,
  type Advancement,
  type AdvancementType,
  type Characteristic,
  type SppEvent,
  type SppEventType,
  type TeamStyle,
} from "~/lib/rules/index.ts";

/** Current persisted state of a player, as needed to compute deltas. */
export interface PlayerState {
  id: string;
  teamId: string;
  spp: number;
  /** Existing advancements (only their SPP cost matters for affordability). */
  advancements: { sppCost: number }[];
}

export interface SppEventInput {
  playerId: string;
  type: SppEventType;
}
export interface MvpInput {
  playerId: string;
}
export interface CasualtyInput {
  /** The INJURED player (on the opposing team). */
  playerId: string;
  /** D16 Casualty roll. */
  d16: number;
  /** D6 Lasting-Injury roll — required only when the casualty causes a −1. */
  d6?: number;
}
export interface WinningsInput {
  teamId: string;
  /** D6 winnings roll (gold = d6 × 10,000). */
  d6: number;
}

/** Non-SPP stat events (catch/foul/ejection/crowd_push) — logged, not scored. */
export interface StatEventInput {
  playerId: string;
  type: StatEventType;
}

/**
 * The one advancement a Sevens team gains from a game. Sevens players earn no
 * SPP; instead exactly one player per team gains a randomly-rolled skill in the
 * post-game sequence, so — unlike eleven-a-side, where advancements are bought
 * later in roster management — this advancement IS part of the game report.
 *
 * The skill is whichever of the two rolled offers the coach accepted (see
 * advancement-roll.ts); the tier follows the route taken.
 */
export interface SevensAdvancementInput {
  teamId: string;
  playerId: string;
  /** Skill name accepted from the roll. */
  skill: string;
  /** Which table was rolled: the coach's pick takes primary, a random player secondary. */
  tier: "primary" | "secondary";
}

/**
 * One D6 of "The Draft": a Sevens player with earned skills may be poached by a
 * professional team and leave the roster for good.
 */
export interface SevensDraftInput {
  playerId: string;
  /** D6 result. Poached when it is <= the player's number of earned skills. */
  d6: number;
  /** Skills the player had going into this game (the roll is against these). */
  skillsGained: number;
}

export interface ReportInput {
  homeTeamId: string;
  awayTeamId: string;
  homeScore: number;
  awayScore: number;
  sppEvents: SppEventInput[];
  mvps: MvpInput[];
  casualties: CasualtyInput[];
  winnings: WinningsInput[];
  /** Optional non-SPP stat events (statEvents feature). */
  statEvents?: StatEventInput[];
  /**
   * Which game this was. A match is always style-pure — a Sevens team can only
   * be matched against another Sevens team — so one value covers both sides.
   * Defaults to eleven-a-side.
   */
  style?: TeamStyle;
  /** Sevens only: the one post-game advancement per team. */
  sevensAdvancements?: SevensAdvancementInput[];
  /** Sevens only: "The Draft" poaching rolls. */
  sevensDraftRolls?: SevensDraftInput[];
}

/** The change to apply to a single player on commit. */
export interface PlayerUpdate {
  playerId: string;
  sppGained: number;
  newAdvancements: Advancement[];
  missingGamesDelta: number;
  nigglingDelta: number;
  characteristicReductions: Characteristic[];
  dead: boolean;
  /**
   * Sevens' "The Draft": the player was poached by a professional team and has
   * left the roster. Distinct from `dead` — they are alive, they keep their
   * whole record, they are simply no longer yours.
   *
   * Optional because commit plans are PERSISTED (`match.commit_plan`), and
   * every plan stored before Sevens existed genuinely lacks the field; absent
   * reads as false when such a game is later reversed.
   */
  departed?: boolean;
}

export interface TeamUpdate {
  teamId: string;
  winningsGold: number;
}

export interface CommitPlan {
  playerUpdates: PlayerUpdate[];
  teamUpdates: TeamUpdate[];
  /** Non-empty ⇒ the report is not legal and must not be committed. */
  errors: string[];
}

const WINNINGS_PER_PIP = 10_000;

function emptyUpdate(playerId: string): PlayerUpdate {
  return {
    playerId,
    sppGained: 0,
    newAdvancements: [],
    missingGamesDelta: 0,
    nigglingDelta: 0,
    characteristicReductions: [],
    dead: false,
    departed: false,
  };
}

/**
 * Build the free skill advancement a Sevens game awards. Unlike an
 * eleven-a-side advancement there is nothing to afford — Sevens players never
 * bank SPP — so the record costs 0 SPP and carries only its value in gold.
 * The skill is always randomly rolled, hence the `random_*` type.
 */
export function buildSevensAdvancement(
  skill: string,
  tier: "primary" | "secondary",
  advNumber: number,
): Advancement {
  const type: AdvancementType =
    tier === "primary" ? "random_primary" : "random_secondary";
  return {
    index: advNumber,
    type,
    kind: "skill",
    value: skill,
    sppCost: 0,
    valueGp: skillValueGp(tier, isEliteSkill(skill)),
  };
}

/**
 * The single-advancement affordability + record-building step (SPP cost at the
 * next tier, skill/characteristic value, Elite +10k). Advancements are bought
 * ONLY in roster management ("Develop players", see team-manage) — never in a
 * game report — and this is that purchase's pure core. Never touches the DB.
 *
 * @param type      how the SPP is spent (random/chosen primary/secondary, or +1
 *                  characteristic).
 * @param value     the skill name, or characteristic ("MA"/"ST"/"AG"/"PA"/"AV").
 * @param advNumber the player's NEXT advancement number (existing count + 1) —
 *                  sets the SPP cost tier.
 * @param available SPP the player may spend (banked SPP − what earlier
 *                  advancements have already spent).
 * @returns the built {@link Advancement} record, or an `error` explaining why it
 *          can't be taken (unaffordable, or an unknown characteristic).
 */
export function buildAdvancement(
  type: AdvancementType,
  value: string,
  advNumber: number,
  available: number,
): { advancement: Advancement } | { error: string } {
  const cost = sppCost(type, advNumber);
  if (cost > available) {
    return { error: `cannot afford ${type} (needs ${cost} SPP, has ${available})` };
  }
  const kind: Advancement["kind"] = isSkillType(type) ? "skill" : "characteristic";
  let valueGp: number;
  if (isSkillType(type)) {
    valueGp = skillValueGp(skillTierOf(type), isEliteSkill(value));
  } else if (value in CHARACTERISTIC_VALUE) {
    valueGp = CHARACTERISTIC_VALUE[value as Characteristic];
  } else {
    return { error: `unknown characteristic "${value}"` };
  }
  return {
    advancement: { index: advNumber, type, kind, value, sppCost: cost, valueGp },
  };
}

/**
 * Compute the exact roster/treasury changes a report produces (SPP gains,
 * injuries, winnings — a game never buys advancements). Never mutates its inputs.
 * Any illegality (unknown player, missing lasting-injury die) is reported in
 * `errors` and the plan must not be applied.
 */
export interface CommitPlanOptions {
  /**
   * Override how a winnings roll becomes gold (default D6 × 10,000). The full
   * Dedicated-Fans formula is injected here by the server (winningsFormula flag).
   */
  winningsGold?: (w: WinningsInput) => number;
}

export function buildCommitPlan(
  players: PlayerState[],
  report: ReportInput,
  options: CommitPlanOptions = {},
): CommitPlan {
  const byId = new Map(players.map((p) => [p.id, p]));
  const updates = new Map<string, PlayerUpdate>();
  const errors: string[] = [];
  const ruleset = rulesetFor(report.style);
  const earnsSpp = ruleset.progression === "spp";

  const update = (playerId: string): PlayerUpdate | null => {
    if (!byId.has(playerId)) {
      errors.push(`Unknown player ${playerId}.`);
      return null;
    }
    let u = updates.get(playerId);
    if (!u) {
      u = emptyUpdate(playerId);
      updates.set(playerId, u);
    }
    return u;
  };

  // 1–3. SPP from events + flat-4 MVP.
  //
  // Sevens players "do not earn Star Player Points for their achievements", so
  // at Sevens the events are still recorded — touchdowns derive the score, and
  // the stats pages count them — but they bank nothing. Sevens progression is
  // the free post-game skill below instead.
  const eventsByPlayer = new Map<string, SppEvent[]>();
  const pushEvent = (playerId: string, type: SppEventType) => {
    if (!update(playerId)) return;
    const list = eventsByPlayer.get(playerId) ?? [];
    list.push({ type });
    eventsByPlayer.set(playerId, list);
  };
  for (const e of report.sppEvents) pushEvent(e.playerId, e.type);
  for (const m of report.mvps) pushEvent(m.playerId, "mvp");
  if (earnsSpp) {
    for (const [playerId, events] of eventsByPlayer) {
      const u = updates.get(playerId)!;
      u.sppGained = sppForEvents(events);
    }
  }

  // 4. Injuries.
  for (const c of report.casualties) {
    const u = update(c.playerId);
    if (!u) continue;
    const result = casualtyResult(c.d16);
    const effect = CASUALTY_EFFECTS[result];
    u.missingGamesDelta += effect.missGames;
    if (effect.niggling) u.nigglingDelta += 1;
    if (effect.dead) u.dead = true;
    if (effect.characteristicLoss) {
      if (c.d6 === undefined) {
        errors.push(
          `Casualty on ${c.playerId} needs a D6 lasting-injury roll.`,
        );
        continue;
      }
      u.characteristicReductions.push(lastingInjury(c.d6));
    }
  }

  // At eleven-a-side a game NEVER buys advancements: players earn SPP here
  // (banked on commit) and spend it later in roster management (see
  // buildAdvancement + team-manage), so the plan carries SPP/injuries/winnings
  // only. Sevens is the opposite — no SPP, and the advancement happens in the
  // post-game sequence itself, so steps 4a/4b below do write newAdvancements.

  if (!earnsSpp) {
    // 4a. "The Draft" — run BEFORE the advancement, because the rules place it
    // in step 1 of the post-game sequence (alongside deleting dead players)
    // while the advancement comes later. A skill gained from THIS game
    // therefore cannot get its owner poached in the same game.
    for (const roll of report.sevensDraftRolls ?? []) {
      const u = update(roll.playerId);
      if (!u) continue;
      const { exposed, threshold } = draftExposure(roll.skillsGained);
      if (!exposed) {
        errors.push(
          `${roll.playerId} has no earned skills and is not exposed to the Draft.`,
        );
        continue;
      }
      if (roll.d6 < 1 || roll.d6 > SEVENS_DRAFT.die) {
        errors.push(`Draft roll for ${roll.playerId} must be 1-${SEVENS_DRAFT.die}.`);
        continue;
      }
      if (roll.d6 <= threshold) u.departed = true;
    }

    // 4b. One player per team gains a randomly-rolled skill.
    const advancedTeams = new Set<string>();
    for (const adv of report.sevensAdvancements ?? []) {
      const player = byId.get(adv.playerId);
      const u = update(adv.playerId);
      if (!u || !player) continue;
      if (player.teamId !== adv.teamId) {
        errors.push(`${adv.playerId} is not on team ${adv.teamId}.`);
        continue;
      }
      if (advancedTeams.has(adv.teamId)) {
        errors.push(
          `A Sevens team advances ${SEVENS_ADVANCEMENTS_PER_GAME} player per game.`,
        );
        continue;
      }
      // "a single player … that did not suffer an Injury table result of 12, DEAD".
      if (u.dead) {
        errors.push(`${adv.playerId} was killed in this game and cannot advance.`);
        continue;
      }
      if (!adv.skill.trim()) {
        errors.push(`No skill was recorded for ${adv.playerId}.`);
        continue;
      }
      // The skill name is NOT checked against the reference data here: this
      // module stays free of it (as registration.ts does, via injection). The
      // caller has the stronger check anyway — the accepted skill must be one
      // of the two the dice actually offered.
      advancedTeams.add(adv.teamId);
      u.newAdvancements.push(
        buildSevensAdvancement(
          adv.skill,
          adv.tier,
          player.advancements.length + u.newAdvancements.length + 1,
        ),
      );
    }
  } else if (
    (report.sevensAdvancements?.length ?? 0) > 0 ||
    (report.sevensDraftRolls?.length ?? 0) > 0
  ) {
    errors.push("Sevens progression was reported for an eleven-a-side game.");
  }

  // 5. Winnings → treasury (default D6×10k; server may inject the full formula).
  const toGold = options.winningsGold ?? ((w: WinningsInput) => w.d6 * WINNINGS_PER_PIP);
  const teamUpdates: TeamUpdate[] = report.winnings.map((w) => ({
    teamId: w.teamId,
    winningsGold: toGold(w),
  }));

  return {
    playerUpdates: [...updates.values()],
    teamUpdates,
    errors,
  };
}

// --- Applying / reversing a plan (for commit and commissioner re-edit) --------
// A committed result can be corrected by REVERSING the exact plan that was
// applied (stored at commit time) and re-applying an amended one. These pure
// helpers make that exact and unit-testable: reverse(apply(s, u), u) === s.

/** The mutable development state of a player that a commit changes. */
export interface DevState {
  spp: number;
  advancements: Advancement[];
  missingGames: number;
  niggling: number;
  characteristicReductions: Characteristic[];
  dead: boolean;
  /** Poached out of the league by "The Draft" (Sevens). */
  departed?: boolean;
}

/** Apply a player's plan update (forward). */
export function applyUpdate(s: DevState, u: PlayerUpdate): DevState {
  return {
    spp: s.spp + u.sppGained,
    advancements: [...s.advancements, ...u.newAdvancements],
    missingGames: s.missingGames + u.missingGamesDelta,
    niggling: s.niggling + u.nigglingDelta,
    characteristicReductions: [
      ...s.characteristicReductions,
      ...u.characteristicReductions,
    ],
    dead: s.dead || u.dead,
    departed: (s.departed ?? false) || (u.departed ?? false),
  };
}

/** Reverse a previously-applied plan update (inverse of applyUpdate). */
export function reverseUpdate(s: DevState, u: PlayerUpdate): DevState {
  // Advancements added by this commit carry unique, monotonically-increasing
  // indices, so removing by index is exact.
  const removeIdx = new Set(u.newAdvancements.map((a) => a.index));
  const reductions = [...s.characteristicReductions];
  for (const c of u.characteristicReductions) {
    const i = reductions.indexOf(c);
    if (i >= 0) reductions.splice(i, 1);
  }
  return {
    spp: s.spp - u.sppGained,
    advancements: s.advancements.filter((a) => !removeIdx.has(a.index)),
    missingGames: s.missingGames - u.missingGamesDelta,
    niggling: s.niggling - u.nigglingDelta,
    characteristicReductions: reductions,
    // The only sensible inverse of a boolean: a commit that killed the player
    // un-kills them on reversal (a dead player can't feature in a later game).
    dead: u.dead ? false : s.dead,
    // Same reasoning for a poached player: reversing the game that took them
    // puts them back on the roster.
    departed: u.departed ? false : (s.departed ?? false),
  };
}

// --- Derived score -----------------------------------------------------------

/**
 * The match score, DERIVED from the touchdown events attributed to each team's
 * players — the single source of truth, so the score can never drift from the
 * per-player attributions. `players` supplies the player→team mapping.
 */
export function deriveScores(
  players: { id: string; teamId: string }[],
  report: ReportInput,
): { homeScore: number; awayScore: number } {
  const teamOf = new Map(players.map((p) => [p.id, p.teamId]));
  let homeScore = 0;
  let awayScore = 0;
  for (const e of report.sppEvents) {
    if (e.type !== "touchdown") continue;
    const team = teamOf.get(e.playerId);
    if (team === report.homeTeamId) homeScore++;
    else if (team === report.awayTeamId) awayScore++;
  }
  return { homeScore, awayScore };
}

// --- Event (de)serialization -------------------------------------------------
// A report is persisted as append-only match_events. These pure mappers keep the
// event vocabulary and the ReportInput shape in sync, so the commit path can
// reconstruct exactly what was filed. Pure ⇒ unit-tested.

/** The minimal shape of a stored match event (matches the match_events table). */
export interface StagedEvent {
  type: string;
  playerId: string | null;
  payload: Record<string, unknown>;
}

/** Map SppEventType → the namespaced event-vocabulary string. */
const SPP_EVENT_TYPE: Record<SppEventType, string> = {
  touchdown: MATCH_EVENT_TYPES.touchdown,
  completion: MATCH_EVENT_TYPES.completion,
  throw_teammate: MATCH_EVENT_TYPES.throwTeammate,
  deflection: MATCH_EVENT_TYPES.deflection,
  interception: MATCH_EVENT_TYPES.interception,
  casualty: MATCH_EVENT_TYPES.casualty,
  mvp: MATCH_EVENT_TYPES.mvp,
};

/** Serialize a report into ordered, append-only events. */
export function reportToEvents(report: ReportInput): StagedEvent[] {
  const events: StagedEvent[] = [
    {
      type: MATCH_EVENT_TYPES.resultFiled,
      playerId: null,
      payload: { homeScore: report.homeScore, awayScore: report.awayScore },
    },
  ];
  for (const e of report.sppEvents) {
    events.push({
      type: SPP_EVENT_TYPE[e.type],
      playerId: e.playerId,
      payload: { sppType: e.type },
    });
  }
  for (const m of report.mvps) {
    events.push({
      type: MATCH_EVENT_TYPES.mvp,
      playerId: m.playerId,
      payload: { sppType: "mvp" },
    });
  }
  for (const c of report.casualties) {
    events.push({
      type: MATCH_EVENT_TYPES.injury,
      playerId: c.playerId,
      payload: c.d6 === undefined ? { d16: c.d16 } : { d16: c.d16, d6: c.d6 },
    });
  }
  for (const w of report.winnings) {
    events.push({
      type: MATCH_EVENT_TYPES.winnings,
      playerId: null,
      payload: { teamId: w.teamId, d6: w.d6 },
    });
  }
  for (const s of report.statEvents ?? []) {
    events.push({
      type: STAT_EVENT_TYPE[s.type],
      playerId: s.playerId,
      payload: { statType: s.type },
    });
  }
  for (const a of report.sevensAdvancements ?? []) {
    events.push({
      type: MATCH_EVENT_TYPES.sevensAdvancement,
      playerId: a.playerId,
      payload: { teamId: a.teamId, skill: a.skill, tier: a.tier },
    });
  }
  for (const d of report.sevensDraftRolls ?? []) {
    events.push({
      type: MATCH_EVENT_TYPES.sevensDraft,
      playerId: d.playerId,
      payload: { d6: d.d6, skillsGained: d.skillsGained },
    });
  }
  return events;
}

const STAT_EVENT_TYPE: Record<StatEventType, string> = {
  catch: MATCH_EVENT_TYPES.catch,
  foul: MATCH_EVENT_TYPES.foul,
  ejection: MATCH_EVENT_TYPES.ejection,
  crowd_push: MATCH_EVENT_TYPES.crowdPush,
};

/** Reconstruct a ReportInput from stored events (the commit path's input). */
export function reportFromEvents(
  events: StagedEvent[],
  teams: { homeTeamId: string; awayTeamId: string; style?: TeamStyle },
): ReportInput {
  const report: ReportInput = {
    homeTeamId: teams.homeTeamId,
    awayTeamId: teams.awayTeamId,
    homeScore: 0,
    awayScore: 0,
    sppEvents: [],
    mvps: [],
    casualties: [],
    winnings: [],
    // The style is a property of the TEAMS, not of any event, so it is supplied
    // by the caller rather than reconstructed from the log.
    style: teams.style,
  };

  for (const ev of events) {
    switch (ev.type) {
      case MATCH_EVENT_TYPES.resultFiled:
        report.homeScore = Number(ev.payload.homeScore ?? 0);
        report.awayScore = Number(ev.payload.awayScore ?? 0);
        break;
      case MATCH_EVENT_TYPES.mvp:
        if (ev.playerId) report.mvps.push({ playerId: ev.playerId });
        break;
      case MATCH_EVENT_TYPES.injury:
        if (ev.playerId) {
          report.casualties.push({
            playerId: ev.playerId,
            d16: Number(ev.payload.d16),
            d6:
              ev.payload.d6 === undefined ? undefined : Number(ev.payload.d6),
          });
        }
        break;
      // Historical `player.advancement` events (from games filed before
      // advancements moved to roster management) are intentionally ignored — a
      // reconstructed report never carries advancements.
      case MATCH_EVENT_TYPES.advancement:
        break;
      case MATCH_EVENT_TYPES.winnings:
        report.winnings.push({
          teamId: String(ev.payload.teamId),
          d6: Number(ev.payload.d6),
        });
        break;
      case MATCH_EVENT_TYPES.sevensAdvancement:
        if (ev.playerId) {
          (report.sevensAdvancements ??= []).push({
            teamId: String(ev.payload.teamId),
            playerId: ev.playerId,
            skill: String(ev.payload.skill),
            tier: ev.payload.tier === "secondary" ? "secondary" : "primary",
          });
        }
        break;
      case MATCH_EVENT_TYPES.sevensDraft:
        if (ev.playerId) {
          (report.sevensDraftRolls ??= []).push({
            playerId: ev.playerId,
            d6: Number(ev.payload.d6),
            skillsGained: Number(ev.payload.skillsGained),
          });
        }
        break;
      case MATCH_EVENT_TYPES.catch:
      case MATCH_EVENT_TYPES.foul:
      case MATCH_EVENT_TYPES.ejection:
      case MATCH_EVENT_TYPES.crowdPush:
        if (ev.playerId && typeof ev.payload.statType === "string") {
          (report.statEvents ??= []).push({
            playerId: ev.playerId,
            type: ev.payload.statType as StatEventType,
          });
        }
        break;
      default:
        // Any SPP-earning player event carries its SppEventType in the payload.
        if (ev.playerId && typeof ev.payload.sppType === "string") {
          report.sppEvents.push({
            playerId: ev.playerId,
            type: ev.payload.sppType as SppEventType,
          });
        }
    }
  }
  return report;
}
