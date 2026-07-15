/**
 * Post-game report → roster deltas, computed by the rules engine.
 *
 * This is the authoritative, PURE core of the confirm-to-commit flow. The client
 * sends RAW facts (touchdowns/casualty dice/chosen advancements), never computed
 * SPP; this module runs them through the engine to produce the exact changes that
 * `commit` applies to both rosters in one transaction. Being pure, it powers both
 * the live wizard preview (client) and the authoritative commit (server), and is
 * unit-tested directly.
 *
 * BB2025 sequence modelled: SPP from events (+ flat-4 MVP) → injuries from the
 * D16 casualty / D6 lasting-injury tables → spend-SPP advancements (with the
 * value-increase table, incl. Elite +10k) → winnings to treasury.
 */
import { MATCH_EVENT_TYPES } from "~/lib/db/events.ts";
import type { StatEventType } from "~/lib/stat-events.ts";
import {
  CASUALTY_EFFECTS,
  CHARACTERISTIC_VALUE,
  casualtyResult,
  isEliteSkill,
  isSkillType,
  lastingInjury,
  skillTierOf,
  skillValueGp,
  sppCost,
  sppForEvents,
  type Advancement,
  type AdvancementType,
  type Characteristic,
  type SppEvent,
  type SppEventType,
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
export interface AdvancementInput {
  playerId: string;
  type: AdvancementType;
  /** Skill name, or characteristic ("MA"/"ST"/"AG"/"PA"/"AV"). */
  value: string;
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

export interface ReportInput {
  homeTeamId: string;
  awayTeamId: string;
  homeScore: number;
  awayScore: number;
  sppEvents: SppEventInput[];
  mvps: MvpInput[];
  casualties: CasualtyInput[];
  advancements: AdvancementInput[];
  winnings: WinningsInput[];
  /** Optional non-SPP stat events (statEvents feature). */
  statEvents?: StatEventInput[];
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
  };
}

function sppSpent(advs: { sppCost: number }[]): number {
  return advs.reduce((sum, a) => sum + a.sppCost, 0);
}

/**
 * The single-advancement affordability + record-building step, extracted so both
 * the post-game wizard's commit and the between-games "develop players" page use
 * exactly the same rules (SPP cost at the next tier, skill/characteristic value,
 * Elite +10k). Pure — never touches the DB.
 *
 * @param type      how the SPP is spent (random/chosen primary/secondary, or +1
 *                  characteristic).
 * @param value     the skill name, or characteristic ("MA"/"ST"/"AG"/"PA"/"AV").
 * @param advNumber the player's NEXT advancement number (existing count + 1) —
 *                  sets the SPP cost tier.
 * @param available SPP the player may spend (banked + earned this game − already
 *                  spent on earlier advancements).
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
 * Compute the exact roster/treasury changes a report produces. Never mutates its
 * inputs. Any illegality (unknown player, unaffordable advancement, missing
 * lasting-injury die) is reported in `errors` and the plan must not be applied.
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
  const eventsByPlayer = new Map<string, SppEvent[]>();
  const pushEvent = (playerId: string, type: SppEventType) => {
    if (!update(playerId)) return;
    const list = eventsByPlayer.get(playerId) ?? [];
    list.push({ type });
    eventsByPlayer.set(playerId, list);
  };
  for (const e of report.sppEvents) pushEvent(e.playerId, e.type);
  for (const m of report.mvps) pushEvent(m.playerId, "mvp");
  for (const [playerId, events] of eventsByPlayer) {
    const u = updates.get(playerId)!;
    u.sppGained = sppForEvents(events);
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

  // 5. Spend-SPP advancements. Affordability uses SPP gained THIS game plus any
  // banked SPP, minus what earlier advancements (existing + already bought here)
  // have spent. Cost tier is the player's next advancement number.
  const boughtCount = new Map<string, number>();
  const boughtCost = new Map<string, number>();
  for (const a of report.advancements) {
    const player = byId.get(a.playerId);
    const u = update(a.playerId);
    if (!player || !u) continue;

    const already = boughtCount.get(a.playerId) ?? 0;
    const advNumber = player.advancements.length + already + 1;

    const totalSpp = player.spp + u.sppGained;
    const spent = sppSpent(player.advancements) + (boughtCost.get(a.playerId) ?? 0);
    const available = totalSpp - spent;

    const built = buildAdvancement(a.type, a.value, advNumber, available);
    if ("error" in built) {
      errors.push(`${a.playerId} ${built.error}.`);
      continue;
    }

    u.newAdvancements.push(built.advancement);
    boughtCount.set(a.playerId, already + 1);
    boughtCost.set(a.playerId, (boughtCost.get(a.playerId) ?? 0) + built.advancement.sppCost);
  }

  // 6. Winnings → treasury (default D6×10k; server may inject the full formula).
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
  for (const a of report.advancements) {
    events.push({
      type: MATCH_EVENT_TYPES.advancement,
      playerId: a.playerId,
      payload: { advType: a.type, value: a.value },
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
  teams: { homeTeamId: string; awayTeamId: string },
): ReportInput {
  const report: ReportInput = {
    homeTeamId: teams.homeTeamId,
    awayTeamId: teams.awayTeamId,
    homeScore: 0,
    awayScore: 0,
    sppEvents: [],
    mvps: [],
    casualties: [],
    advancements: [],
    winnings: [],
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
      case MATCH_EVENT_TYPES.advancement:
        if (ev.playerId) {
          report.advancements.push({
            playerId: ev.playerId,
            type: ev.payload.advType as AdvancementType,
            value: String(ev.payload.value),
          });
        }
        break;
      case MATCH_EVENT_TYPES.winnings:
        report.winnings.push({
          teamId: String(ev.payload.teamId),
          d6: Number(ev.payload.d6),
        });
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
