import { useEffect, useRef, useState } from "react";
import { Form, Link, data, useFetcher, useSearchParams } from "react-router";
import { and, eq, inArray, isNull, or } from "drizzle-orm";

import type { Route } from "./+types/team-detail";
import { canEditTeam, canEditTeamRoster } from "~/lib/authz/authz.ts";
import {
  getOptionalAuthContext,
  requireAuthContext,
} from "~/lib/authz/guards.server.ts";
import { getDb } from "~/lib/db/index.ts";
import { competitions, matches, players, teams } from "~/lib/db/schema.ts";
import { leaguePath } from "~/lib/league-url.ts";
import { leaguesForStyle } from "~/lib/eternal.server.ts";
import { computeCtv } from "~/lib/teams.ts";
import { resolveTeamDef } from "~/lib/roster-provider.server.ts";
import { useFlag } from "~/lib/use-flags.ts";
import { isEnabled } from "~/lib/flags.ts";
import { flagOverrides, requireFlag } from "~/lib/flags.server.ts";
import { playerAppearances } from "~/lib/db/schema/features.ts";
import { SKILL_CATEGORY_BY_CODE } from "~/data/schema.ts";
import { playerName } from "~/lib/players.ts";
import { advancementRolls } from "~/lib/db/schema/features.ts";
import {
  cryptoD6,
  isRandomType,
  rollOffers,
  skillTable,
  tierForType,
} from "~/lib/advancement-roll.ts";
import { resultsForTeam, teamsRecord, type ResultChar } from "~/lib/stats.ts";
import { availableSkills } from "~/lib/skills.ts";
import { buildAdvancement } from "~/lib/postgame/report.ts";
import {
  ADVANCEMENT_RANKS,
  currentStatLine,
  isSkillType,
  rulesetFor,
  skillTierOf,
  sppCost,
  type AdvancementType,
  type Characteristic,
} from "~/lib/rules/index.ts";

export function meta({ data }: Route.MetaArgs) {
  return [
    { title: data ? `${data.displayName} — BB Leagues` : "Team — BB Leagues" },
  ];
}

/** Advancement types offered by the develop picker (matches the post-game wizard). */
const ADV_TYPES: { key: AdvancementType; label: string }[] = [
  { key: "random_primary", label: "Random primary" },
  { key: "chosen_primary", label: "Chosen primary" },
  { key: "random_secondary", label: "Random secondary" },
  { key: "chosen_secondary", label: "Chosen secondary" },
  { key: "characteristic", label: "Characteristic" },
];
const ADV_TYPE_SET = new Set<string>(ADV_TYPES.map((t) => t.key));
const CHARACTERISTICS: Characteristic[] = ["MA", "ST", "AG", "PA", "AV"];

/** The develop-a-player options the modal needs, or null when the viewer can't edit. */
interface DevelopView {
  available: number;
  advNumber: number;
  costs: Record<AdvancementType, number>;
  primarySkills: string[];
  secondarySkills: string[];
  /** Categories a random roll may draw from — BB2025 makes the coach pick one. */
  primaryCategories: { code: string; name: string }[];
  secondaryCategories: { code: string; name: string }[];
}

/** A roll already made and waiting to be taken (see advancement_rolls). */
interface PendingRoll {
  type: AdvancementType;
  category: string;
  categoryName: string;
  sppCost: number;
  offers: { d1: number; d2: number; row: number; skill: string }[];
  rerolls: { d1: number; d2: number; row: number; skill: string; reason: string }[];
}

/** Skill-category codes as {code, name} for the roll picker. */
function namedCategories(codes: readonly string[]): { code: string; name: string }[] {
  return codes
    .map((code) => ({
      code,
      name: SKILL_CATEGORY_BY_CODE[code as keyof typeof SKILL_CATEGORY_BY_CODE] ?? code,
    }))
    .filter((c) => c.name);
}

/** Blood Bowl treasury/value shorthand: 1,120,000 gp → "1,120k". */
function kgp(n: number): string {
  return `${Math.round(n / 1000).toLocaleString()}k`;
}

/** A player's rank title levels up with each advancement (Rookie → Legend). */
function rankFor(advCount: number): string {
  if (advCount <= 0) return "Rookie";
  return ADVANCEMENT_RANKS[Math.min(advCount, ADVANCEMENT_RANKS.length) - 1]!;
}

export async function loader({ params, request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);

  const team = await db.query.teams.findFirst({
    where: eq(teams.id, params.id),
  });
  if (!team) throw data("Team not found.", { status: 404 });

  const [teamPlayers, comp, auth, teamMatches] = await Promise.all([
    db.select().from(players).where(eq(players.teamId, team.id)),
    team.competitionId
      ? db.query.competitions.findFirst({
          where: eq(competitions.id, team.competitionId),
        })
      : Promise.resolve(undefined),
    getOptionalAuthContext(request, env),
    db
      .select({
        homeTeamId: matches.homeTeamId,
        awayTeamId: matches.awayTeamId,
        homeScore: matches.homeScore,
        awayScore: matches.awayScore,
        state: matches.state,
      })
      .from(matches)
      .where(or(eq(matches.homeTeamId, team.id), eq(matches.awayTeamId, team.id)))
      .orderBy(matches.scheduledAt),
  ]);

  const overrides = await flagOverrides(db);
  const flagEnv = env as unknown as Record<string, unknown>;
  const statEventsOn = isEnabled("statEvents", flagEnv, overrides);
  const rosterManagementOn = isEnabled("rosterManagement", flagEnv, overrides);

  // matches-played per player (statEvents feature): count appearance rows.
  const appearanceCount = new Map<string, number>();
  if (statEventsOn && teamPlayers.length) {
    const rows = await db
      .select({ playerId: playerAppearances.playerId })
      .from(playerAppearances)
      .where(inArray(playerAppearances.playerId, teamPlayers.map((p) => p.id)));
    for (const r of rows) {
      appearanceCount.set(r.playerId, (appearanceCount.get(r.playerId) ?? 0) + 1);
    }
  }

  // Any dice already rolled and awaiting a pick. Loading these means a refresh
  // resumes the ceremony instead of escaping it.
  const pendingRolls = new Map<string, PendingRoll>();
  if (rosterManagementOn && teamPlayers.length) {
    const rows = await db
      .select()
      .from(advancementRolls)
      .where(inArray(advancementRolls.playerId, teamPlayers.map((p) => p.id)));
    for (const r of rows) {
      pendingRolls.set(r.playerId, {
        type: r.type,
        category: r.category,
        categoryName:
          SKILL_CATEGORY_BY_CODE[r.category as keyof typeof SKILL_CATEGORY_BY_CODE] ??
          r.category,
        sppCost: r.sppCost,
        offers: r.offers,
        rerolls: r.rerolls,
      });
    }
  }

  // Resolve the roster def (vendored OR custom CMS roster) for stats + reroll cost.
  const rosterDef = await resolveTeamDef(db, team.teamDefName);
  // Players poached by Sevens' "The Draft" have left, and so have any their
  // coach fired: they neither add to the team's value nor appear on its roster.
  const onRoster = teamPlayers.filter((p) => !p.departed && p.firedAt === null);
  // Fired players are listed apart, oldest firing last. Not the graveyard —
  // they are alive — but a career that ended by decision is worth a record.
  const released = teamPlayers
    .filter((p) => p.firedAt !== null)
    .sort((a, b) => (b.firedAt?.getTime() ?? 0) - (a.firedAt?.getTime() ?? 0));
  const ctv = computeCtv(
    {
      teamDefName: team.teamDefName,
      rerolls: team.rerolls,
      assistantCoaches: team.assistantCoaches,
      cheerleaders: team.cheerleaders,
      apothecary: team.apothecary,
      style: team.style,
    },
    onRoster,
    rosterDef?.reroll_cost,
  );

  const teamRef = { ownerId: team.ownerId, competitionId: team.competitionId };
  const canEdit = auth ? canEditTeam(auth.ctx, teamRef) : false;

  // Joining a league is offered right here, on the page a coach lands on after
  // drafting — the alternative is knowing to look for it under "Hire & staff".
  // A team that has played is pinned to its ladder (see joinCheck), so the
  // control is simply absent rather than present-and-refusing.
  const committedGames = teamMatches.filter(
    (m) => m.state === "committed" && m.homeScore !== null,
  ).length;
  const leagueJoin =
    canEdit && committedGames === 0
      ? {
          currentId: team.competitionId,
          options: (await leaguesForStyle(db, team.style)).map((l) => ({
            id: l.id,
            name: l.name,
          })),
        }
      : null;
  // Owner, admin, or a commissioner of the team's event may edit its roster.
  const canManageRoster = auth
    ? canEditTeamRoster(auth.ctx, teamRef, team.competitionId ? [team.competitionId] : [])
    : false;
  // Develop (spend SPP) is only offered to editors, behind the same flag — and
  // never at Sevens, whose players bank no SPP to spend. Their one advancement
  // per game is recorded in the post-game report instead.
  const ruleset = rulesetFor(team.style);
  const canDevelop =
    canManageRoster && rosterManagementOn && ruleset.progression === "spp";

  const roster = onRoster.map((p) => {
    const def = rosterDef?.players.find(
      (pp) => pp.name === p.positionName || pp.position === p.positionName,
    );
    const earnedSkills = p.advancements
      .filter((a) => a.kind === "skill")
      .map((a) => a.value);
    const reductions = p.characteristicReductions;
    const injured =
      p.dead || p.missingGames > 0 || p.niggling > 0 || reductions.length > 0;

    // Spendable SPP = career total − SPP already sunk into advancements; the
    // gauge measures it against the cheapest possible next advancement.
    const advCount = p.advancements.length;
    const spent = p.advancements.reduce((s, a) => s + a.sppCost, 0);
    const available = p.spp - spent;
    const nextCost = sppCost("random_primary", advCount + 1);

    // The develop picker's options — computed only for editors of a living player,
    // reusing the same skill-access + cost helpers as the post-game wizard.
    let dev: DevelopView | null = null;
    if (canDevelop && !p.dead) {
      const owned = [...(def?.skills ?? []), ...earnedSkills];
      const access = {
        primary: def?.primary ?? [],
        secondary: def?.secondary ?? [],
        owned,
      };
      dev = {
        available,
        advNumber: advCount + 1,
        costs: Object.fromEntries(
          ADV_TYPES.map((t) => [t.key, sppCost(t.key, advCount + 1)]),
        ) as Record<AdvancementType, number>,
        primarySkills: availableSkills(access, "primary"),
        secondarySkills: availableSkills(access, "secondary"),
        primaryCategories: namedCategories(def?.primary ?? []),
        secondaryCategories: namedCategories(def?.secondary ?? []),
      };
    }

    return {
      id: p.id,
      name: playerName(p),
      // An unnamed player already shows their position AS their name, so don't
      // print it a second time underneath.
      position: p.name ? p.positionName : null,
      pendingRoll: pendingRolls.get(p.id) ?? null,
      number: p.number,
      // The player's stats AS THEY STAND — the printed line plus every
      // improvement bought and every reduction a Lasting Injury took. Showing
      // the printed line here would simply be wrong for a developed player.
      stats: def
        ? {
            MA: currentStatLine("MA", def.stats.MA, p.advancements, reductions),
            ST: currentStatLine("ST", def.stats.ST, p.advancements, reductions),
            AG: currentStatLine("AG", def.stats.AG, p.advancements, reductions),
            PA: currentStatLine("PA", def.stats.PA, p.advancements, reductions),
            AV: currentStatLine("AV", def.stats.AV, p.advancements, reductions),
          }
        : null,
      rank: rankFor(advCount),
      startingSkills: def?.skills ?? [],
      earnedSkills,
      spp: p.spp,
      available,
      nextCost,
      ready: available >= nextCost,
      matchesPlayed: appearanceCount.get(p.id) ?? 0,
      flags: {
        dead: p.dead,
        mng: p.missingGames,
        niggling: p.niggling,
        reductions,
      },
      injured,
      dev,
    };
  });

  const fit = roster.filter((p) => !p.injured).length;

  return {
    id: team.id,
    statEventsOn,
    displayName: team.displayName,
    teamDefName: team.teamDefName,
    style: team.style,
    styleLabel: ruleset.label,
    styleName: ruleset.name,
    /** Sevens players never bank SPP, so the SPP gauges are meaningless there. */
    banksSpp: ruleset.progression === "spp",
    ctv,
    treasury: team.treasury,
    rerolls: team.rerolls,
    assistantCoaches: team.assistantCoaches,
    cheerleaders: team.cheerleaders,
    apothecary: team.apothecary,
    dedicatedFans: team.dedicatedFans,
    competition: comp ? { id: comp.id, name: comp.name, slug: comp.slug } : null,
    leagueJoin,
    record: teamsRecord([team.id], teamMatches),
    form: resultsForTeam(team.id, teamMatches).slice(-5),
    fit,
    hurt: roster.length - fit,
    canEdit,
    canManageRoster,
    // Only worth explaining the marks once there is something marked.
    hasDevelopment: roster.some(
      (p) =>
        p.earnedSkills.length > 0 ||
        Object.values(p.stats ?? {}).some((l) => l && l.change !== "none"),
    ),
    roster,
    released: released.map((p) => ({
      id: p.id,
      // Name only, no shirt: the number went back into the pool the moment
      // they were fired, and may already be on someone else's back.
      name: playerName({ name: p.name, positionName: p.positionName }),
      position: p.positionName,
      spp: p.spp,
      advancements: p.advancements.length,
      matchesPlayed: appearanceCount.get(p.id) ?? 0,
      // Formatted here, not in the component: a date rendered with the
      // browser's locale would not match what the server rendered.
      firedOn: p.firedAt!.toISOString().slice(0, 10),
    })),
  };
}

/**
 * Write-guard for the develop action: same rules as the manage page — the
 * rosterManagement flag must be on, and the caller must own the team, be an
 * admin, or commission its competition.
 */
async function loadForWrite(env: Env, id: string, request: Request) {
  const db = getDb(env);
  await requireFlag("rosterManagement", env, db);
  const team = await db.query.teams.findFirst({ where: eq(teams.id, id) });
  if (!team) throw data("Team not found.", { status: 404 });
  const { ctx } = await requireAuthContext(request, env);
  const compIds = team.competitionId ? [team.competitionId] : [];
  if (
    !canEditTeamRoster(
      ctx,
      { ownerId: team.ownerId, competitionId: team.competitionId },
      compIds,
    )
  ) {
    throw new Response("Forbidden", { status: 403 });
  }
  // Fired players are kept but off the roster, so nothing can develop them.
  const roster = await db
    .select()
    .from(players)
    .where(and(eq(players.teamId, team.id), isNull(players.firedAt)));
  const def = await resolveTeamDef(db, team.teamDefName);
  return { db, roster, def };
}

export async function action({ params, request, context }: Route.ActionArgs) {
  const { db, roster, def } = await loadForWrite(
    context.cloudflare.env,
    params.id,
    request,
  );
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const playerId = String(form.get("playerId") ?? "");
  const player = roster.find((p) => p.id === playerId);
  if (!player) return { error: "No such player." };
  if (player.dead) return { error: "A dead player can't advance." };

  /** Owned skills (printed + earned) and the position's category access. */
  const skillAccess = () => {
    const pdef = def?.players.find(
      (pp) => pp.name === player.positionName || pp.position === player.positionName,
    );
    const owned = [
      ...(pdef?.skills ?? []),
      ...player.advancements.filter((a) => a.kind === "skill").map((a) => a.value),
    ];
    return { pdef, owned };
  };
  const spentSpp = player.advancements.reduce((s, a) => s + a.sppCost, 0);
  const availableSpp = player.spp - spentSpp;
  const nextAdvNumber = player.advancements.length + 1;

  // --- Roll the dice for a random advancement -----------------------------
  // This is the point of no return: the roll is made HERE, server-side, and
  // parked in advancement_rolls. A refresh re-reads the same pending roll rather
  // than dealing a new hand, which is what makes "you must take one" true.
  if (intent === "roll") {
    const type = String(form.get("advType") ?? "") as AdvancementType;
    const category = String(form.get("category") ?? "").trim();
    if (!isRandomType(type)) return { error: "That advancement isn't rolled for." };

    const existing = await db.query.advancementRolls.findFirst({
      where: eq(advancementRolls.playerId, playerId),
    });
    if (existing) return { ok: true as const, rolled: true as const };

    const { pdef, owned } = skillAccess();
    const eligible = tierForType(type) === "primary" ? pdef?.primary ?? [] : pdef?.secondary ?? [];
    if (!eligible.includes(category as (typeof eligible)[number])) {
      return { error: "That skill category isn't open to this player." };
    }

    const cost = sppCost(type, nextAdvNumber);
    if (cost > availableSpp) {
      return { error: `This player needs ${cost} SPP and has ${availableSpp}.` };
    }

    const outcome = rollOffers(skillTable([category]), owned, cryptoD6);
    if (outcome.offers.length === 0) {
      return { error: "There are no skills left in that category to roll." };
    }
    await db.insert(advancementRolls).values({
      playerId,
      type,
      category,
      offers: outcome.offers,
      rerolls: outcome.rerolls,
      sppCost: cost,
      advNumber: nextAdvNumber,
      rolledById: null,
    });
    return { ok: true as const, rolled: true as const };
  }

  // --- Take one of the two rolled skills -----------------------------------
  if (intent === "take") {
    const pending = await db.query.advancementRolls.findFirst({
      where: eq(advancementRolls.playerId, playerId),
    });
    if (!pending) return { error: "There is no roll waiting for this player." };

    const chosen = String(form.get("value") ?? "").trim();
    if (!pending.offers.some((o) => o.skill === chosen)) {
      return { error: "That skill wasn't one of the two you rolled." };
    }
    // The roster can have moved since the dice landed (a commissioner edit, say).
    if (pending.advNumber !== nextAdvNumber) {
      await db.delete(advancementRolls).where(eq(advancementRolls.playerId, playerId));
      return { error: "This player changed since the roll — please roll again." };
    }

    const built = buildAdvancement(pending.type, chosen, pending.advNumber, availableSpp);
    if ("error" in built) return { error: `This player ${built.error}.` };

    await db.batch([
      db
        .update(players)
        .set({
          advancements: [...player.advancements, built.advancement],
          updatedAt: new Date(),
        })
        .where(eq(players.id, playerId)),
      db.delete(advancementRolls).where(eq(advancementRolls.playerId, playerId)),
    ]);
    return { ok: true as const };
  }

  if (intent !== "develop") return { error: "Unknown action." };

  // A roll already made must be honoured before anything else is bought —
  // otherwise a coach could dislike both dice and quietly buy a chosen skill
  // instead, which is precisely the escape hatch the ceremony exists to close.
  const blocking = await db.query.advancementRolls.findFirst({
    where: eq(advancementRolls.playerId, playerId),
  });
  if (blocking) {
    return { error: "This player has a roll waiting — take one of the two skills first." };
  }

  const type = String(form.get("advType") ?? "") as AdvancementType;
  const value = String(form.get("value") ?? "").trim();
  if (!ADV_TYPE_SET.has(type)) return { error: "Invalid advancement type." };
  if (isRandomType(type)) return { error: "A random skill must be rolled for." };
  if (!value) return { error: "Pick a skill or characteristic to gain." };

  // Server-authoritative legality: the value must be a real option for THIS
  // player — a characteristic, or an available skill in the right category (not
  // already owned). Never trust the client's option list.
  if (isSkillType(type)) {
    const { pdef, owned } = skillAccess();
    const access = { primary: pdef?.primary ?? [], secondary: pdef?.secondary ?? [], owned };
    if (!availableSkills(access, skillTierOf(type)).includes(value)) {
      return { error: "That skill isn't available to this player." };
    }
  } else if (!(CHARACTERISTICS as string[]).includes(value)) {
    return { error: "Unknown characteristic." };
  }

  // Affordability + the advancement record are built by the SAME pure helper the
  // wizard uses. SPP is a career total that never decreases — spending it just
  // records the advancement (raising CTV); available SPP is derived from spend.
  const built = buildAdvancement(type, value, nextAdvNumber, availableSpp);
  if ("error" in built) return { error: `This player ${built.error}.` };

  await db
    .update(players)
    .set({ advancements: [...player.advancements, built.advancement], updatedAt: new Date() })
    .where(eq(players.id, playerId));
  return { ok: true as const };
}

const STAT_HEADS = ["MA", "ST", "AG", "PA", "AV"] as const;

type RosterPlayer = Awaited<ReturnType<typeof loader>>["roster"][number];

export default function TeamDetail({ loaderData }: Route.ComponentProps) {
  const t = loaderData;
  const manageOn = useFlag("rosterManagement");
  const develop = useFetcher<typeof action>();

  // The player whose develop modal is open (id → looked up fresh each render, so
  // it reflects the revalidated roster after a successful advancement).
  const [openId, setOpenId] = useState<string | null>(null);
  const openPlayer = openId ? t.roster.find((p) => p.id === openId) ?? null : null;

  // A roll left pending re-opens itself on load. The dice are already down and
  // recorded server-side, so the coach is brought back to the choice rather than
  // finding a quietly locked player later.
  useEffect(() => {
    if (openId !== null) return;
    const waiting = t.roster.find((p) => p.pendingRoll);
    if (waiting) setOpenId(waiting.id);
  }, [t.roster, openId]);

  return (
    <div className="space-y-8">
      <div>
        <Link to="/" className="text-sm text-muted hover:text-gold">
          ← Home
        </Link>
      </div>

      {/* ── Team dossier ─────────────────────────────────────────────── */}
      <section className="overflow-hidden rounded-xl border border-line bg-surface">
        <div className="p-5 sm:p-6">
          <div className="font-label text-xs uppercase tracking-[0.2em] text-muted">
            {t.teamDefName}
            {" · "}
            <span title={t.styleName} className="text-gold">
              {t.styleLabel}
            </span>
            {t.competition ? (
              <>
                {" · "}
                <Link
                  to={leaguePath(t.competition.slug)}
                  className="text-gold hover:underline"
                >
                  {t.competition.name}
                </Link>
              </>
            ) : (
              <> · unaffiliated</>
            )}
          </div>

          <div className="mt-1 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
            <h1 className="font-display text-4xl uppercase leading-[0.95] text-parchment sm:text-6xl">
              {t.displayName}
            </h1>
            <div className="text-right">
              <div className="font-display text-3xl leading-none text-parchment">
                {t.record.wins}
                <span className="text-muted">–</span>
                {t.record.draws}
                <span className="text-muted">–</span>
                {t.record.losses}
              </div>
              <div className="font-label text-[0.6rem] uppercase tracking-[0.3em] text-muted">
                W · D · L
              </div>
              {t.form.length > 0 && <FormPips form={t.form} />}
            </div>
          </div>

          <hr className="chalk-line my-5" />

          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <TeamStat label="Team value" value={kgp(t.ctv)} accent />
            <TeamStat label="Treasury" value={kgp(t.treasury)} />
            <TeamStat label="Re-rolls" value={String(t.rerolls)} />
            <TeamStat label="Fan factor" value={String(t.dedicatedFans)} />
            <TeamStat
              label="Apothecary"
              value={t.apothecary ? "Yes" : "—"}
              accent={t.apothecary}
              muted={!t.apothecary}
            />
          </dl>

          {(t.assistantCoaches > 0 || t.cheerleaders > 0) && (
            <p className="mt-3 text-xs text-muted">
              {t.assistantCoaches} assistant coaches · {t.cheerleaders} cheerleaders
            </p>
          )}

          {t.canManageRoster && (
            <div className="mt-5 flex flex-wrap items-center gap-2">
              <span className="rounded bg-surface-2 px-2 py-0.5 text-xs text-gold">
                You can edit this roster
              </span>
              {manageOn && (
                <Link
                  to={`/teams/${t.id}/manage`}
                  className="rounded border border-line px-3 py-1 text-xs font-medium hover:border-gold hover:text-gold"
                >
                  Hire &amp; staff →
                </Link>
              )}
            </div>
          )}
        </div>
      </section>

      {t.leagueJoin && (
        <LeagueJoinCard
          teamId={t.id}
          join={t.leagueJoin}
          styleLabel={t.styleLabel}
        />
      )}

      {/* ── Squad ────────────────────────────────────────────────────── */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-display text-2xl uppercase tracking-wide text-blood-bright">
            Squad
          </h2>
          <div className="font-label text-xs uppercase tracking-[0.15em] text-muted">
            {t.roster.length} rostered · {t.fit} fit
            {t.hurt > 0 && (
              <>
                {" · "}
                <span className="text-blood-bright">{t.hurt} hurt</span>
              </>
            )}
          </div>
        </div>

        {/* Line of scrimmage. */}
        <hr className="chalk-line" />

        {t.hasDevelopment && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.7rem] text-muted">
            <span className="font-label uppercase tracking-widest">
              Since hiring
            </span>
            <span className="flex items-center gap-1">
              <span className="text-gold">★</span> skill earned
            </span>
            <span className="flex items-center gap-1">
              <span className="text-gold">▲</span> characteristic earned
            </span>
            <span className="flex items-center gap-1">
              <span className="text-blood-bright">▼</span> lost to a lasting
              injury
            </span>
          </div>
        )}

        {t.roster.length > 0 ? (
          <div className="pitch-field space-y-2 rounded-xl border border-turf-line/50 p-2 sm:p-3">
            {t.roster.map((p, i) => (
              <PlayerCard
                key={p.id}
                p={p}
                index={i}
                delayMs={i * 60}
                statEventsOn={t.statEventsOn}
                banksSpp={t.banksSpp}
                onDevelop={p.dev ? () => setOpenId(p.id) : undefined}
              />
            ))}
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-turf-line px-4 py-12 text-center">
            <div className="font-display text-lg uppercase tracking-wide text-muted">
              No players signed
            </div>
            <p className="mt-1 text-sm text-muted">
              {t.canManageRoster && manageOn ? (
                <Link to={`/teams/${t.id}/manage`} className="text-gold hover:underline">
                  Draft a squad in roster management.
                </Link>
              ) : (
                "This roster is empty until the coach drafts a squad."
              )}
            </p>
          </div>
        )}
      </section>

      {/* ── Released ─────────────────────────────────────────────────── */}
      {t.released.length > 0 && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-label text-xs uppercase tracking-[0.2em] text-muted">
              Released
            </h2>
            <span className="font-label text-xs uppercase tracking-[0.15em] text-muted">
              {t.released.length} let go
            </span>
          </div>
          <ul className="divide-y divide-line/60 rounded-lg border border-line/60">
            {t.released.map((p) => (
              <li
                key={p.id}
                className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-3 py-2 text-sm"
              >
                <span className="text-parchment">
                  {p.name}
                  {p.name !== p.position && (
                    <span className="text-muted"> · {p.position}</span>
                  )}
                </span>
                <span className="text-xs text-muted">
                  {p.matchesPlayed} {p.matchesPlayed === 1 ? "game" : "games"}
                  {t.banksSpp && ` · ${p.spp} SPP`}
                  {p.advancements > 0 &&
                    ` · ${p.advancements} ${p.advancements === 1 ? "advancement" : "advancements"}`}
                  {" · fired "}
                  {p.firedOn}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <DevelopModal
        player={openPlayer}
        fetcher={develop}
        onClose={() => setOpenId(null)}
      />
    </div>
  );
}

/**
 * Join a league from the team page.
 *
 * Shown to whoever may edit the team, for as long as the team is free to move
 * (see joinCheck). A team with no league cannot be challenged by anyone, so
 * this is the one thing a coach must not have to go looking for after drafting.
 */
function LeagueJoinCard({
  teamId,
  join,
  styleLabel,
}: {
  teamId: string;
  join: { currentId: string | null; options: { id: string; name: string }[] };
  styleLabel: string;
}) {
  const [params] = useSearchParams();
  const error = params.get("joinError");

  return (
    <section className="rounded-xl border border-line bg-surface p-4 sm:p-5">
      <h2 className="font-label text-xs uppercase tracking-[0.2em] text-muted">
        League
      </h2>

      {join.options.length === 0 ? (
        <p className="mt-2 text-sm text-muted">
          No {styleLabel} league exists yet.{" "}
          <Link to="/league/new" className="text-gold hover:underline">
            Start one
          </Link>{" "}
          and this team can play in it.
        </p>
      ) : (
        <>
          <p className="mt-1 text-sm text-muted">
            {join.currentId
              ? "Change it freely until this team has played a game."
              : "Not in a league — join one to be challenged."}
          </p>
          <Form
            method="post"
            action={`/teams/${teamId}/league`}
            className="mt-3 flex flex-wrap items-center gap-2"
          >
            <input type="hidden" name="redirectTo" value={`/teams/${teamId}`} />
            <select
              name="leagueId"
              defaultValue={join.currentId ?? ""}
              className="rounded border border-line bg-surface px-3 py-2 text-sm"
            >
              <option value="">No league</option>
              {join.options.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
            <button className="rounded bg-blood px-4 py-2 text-sm font-medium text-paper hover:bg-blood-bright">
              {join.currentId ? "Save" : "Join"}
            </button>
          </Form>
        </>
      )}

      {error && (
        <p className="mt-3 rounded border border-blood/50 bg-blood/10 p-2 text-sm text-blood-bright">
          {error}
        </p>
      )}
    </section>
  );
}

/* ── Header pieces ──────────────────────────────────────────────────── */

function TeamStat({
  label,
  value,
  accent,
  muted,
}: {
  label: string;
  value: string;
  accent?: boolean;
  muted?: boolean;
}) {
  const valueClass = accent
    ? "text-3xl text-gold"
    : muted
      ? "text-2xl text-muted"
      : "text-2xl text-parchment";
  return (
    <div className="rounded-lg border border-line bg-surface-2/50 px-3 py-2.5">
      <div className="font-label text-[0.6rem] uppercase tracking-[0.2em] text-muted">
        {label}
      </div>
      <div className={`mt-1 font-display leading-none ${valueClass}`}>{value}</div>
    </div>
  );
}

function FormPips({ form }: { form: ResultChar[] }) {
  const tone: Record<ResultChar, string> = {
    W: "bg-gold text-pitch",
    L: "bg-blood text-parchment",
    D: "bg-surface-2 text-muted ring-1 ring-line",
  };
  return (
    <div className="mt-1.5 flex justify-end gap-1" title="Recent form (last 5)">
      {form.map((r, i) => (
        <span
          key={i}
          className={`flex h-4 w-4 items-center justify-center rounded-sm font-label text-[0.6rem] leading-none ${tone[r]}`}
        >
          {r}
        </span>
      ))}
    </div>
  );
}

/* ── Player dossier card ────────────────────────────────────────────── */

function PlayerCard({
  p,
  index,
  delayMs,
  statEventsOn,
  banksSpp,
  onDevelop,
}: {
  p: RosterPlayer;
  index: number;
  delayMs: number;
  statEventsOn: boolean;
  /** False at Sevens, whose players never bank SPP — the gauge would read 0/x. */
  banksSpp: boolean;
  onDevelop?: () => void;
}) {
  // Casualty ramp: fit (turf green) → hurt (blood) → dead (bright blood).
  const edge = p.flags.dead
    ? "var(--color-blood-bright)"
    : p.injured
      ? "var(--color-blood)"
      : "var(--color-turf-line)";

  return (
    <article
      className={`group rounded-lg border border-line bg-surface/70 px-3 py-3 transition-colors hover:border-gold ${
        p.flags.dead ? "opacity-60" : ""
      }`}
      style={{ borderLeftWidth: "3px", borderLeftColor: edge }}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-turf-line bg-turf font-display text-2xl leading-none text-chalk">
          {p.number ?? index + 1}
        </div>

        <div className="min-w-[9rem] flex-1">
          <div className="flex items-center gap-2">
            <span
              className={`font-display text-xl leading-tight ${
                p.flags.dead ? "text-blood-bright line-through" : "text-parchment"
              }`}
            >
              {p.name}
            </span>
            {p.flags.dead && (
              <span className="text-blood-bright" title="Killed">
                ✝
              </span>
            )}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs">
            {p.position && (
              <span className="uppercase tracking-wide text-muted">{p.position}</span>
            )}
            <RankBadge rank={p.rank} />
          </div>
        </div>

        <StatBlock stats={p.stats} />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-[10rem] flex-1 flex-wrap items-center gap-1">
          {p.startingSkills.map((s) => (
            <SkillChip key={s} skill={s} />
          ))}
          {p.earnedSkills.map((s) => (
            <SkillChip key={`e-${s}`} skill={s} earned />
          ))}
          {p.startingSkills.length === 0 && p.earnedSkills.length === 0 && (
            <span className="text-xs text-muted">No skills</span>
          )}
        </div>

        {statEventsOn && (
          <span className="font-label text-[0.65rem] uppercase tracking-widest text-muted">
            {p.matchesPlayed} games
          </span>
        )}

        {/* A killed player can't advance — the KILLED chip carries the row. */}
        {banksSpp && !p.flags.dead && (
          <SppGauge
            name={p.name}
            available={p.available}
            spp={p.spp}
            nextCost={p.nextCost}
            ready={p.ready}
            delayMs={delayMs}
            onDevelop={onDevelop}
          />
        )}
      </div>

      {p.injured && <StatusChips flags={p.flags} />}
    </article>
  );
}

function RankBadge({ rank }: { rank: string }) {
  if (rank === "Rookie") {
    return (
      <span className="rounded-sm border border-line px-1.5 py-0.5 font-label text-[0.6rem] uppercase tracking-widest text-muted">
        {rank}
      </span>
    );
  }
  const top = rank === "Legend" || rank === "Superstar";
  return (
    <span
      className={`rounded-sm px-1.5 py-0.5 font-label text-[0.6rem] uppercase tracking-widest ${
        top ? "bg-gold text-pitch" : "border border-gold/40 text-gold"
      }`}
    >
      {rank}
    </span>
  );
}

/**
 * The stat line. A value that has moved since the player was hired is marked —
 * gold for earned, blood for taken by injury — with the printed value kept in
 * the tooltip so the change can always be read against its origin.
 */
function StatBlock({ stats }: { stats: RosterPlayer["stats"] }) {
  if (!stats) {
    return <div className="shrink-0 text-xs text-muted">no stat data</div>;
  }
  return (
    <div className="flex shrink-0 gap-1">
      {STAT_HEADS.map((h) => {
        const line = stats[h];
        const change = line?.change ?? "none";
        const frame =
          change === "improved"
            ? "border-gold/60 bg-gold/10"
            : change === "reduced"
              ? "border-blood/60 bg-blood/10"
              : "border-line bg-surface-2";
        const value =
          change === "improved"
            ? "text-gold"
            : change === "reduced"
              ? "text-blood-bright"
              : "text-parchment";
        const title =
          !line || change === "none"
            ? undefined
            : change === "improved"
              ? `${h} ${line.base} → ${line.display}, earned through play`
              : `${h} ${line.base} → ${line.display}, lost to a lasting injury`;
        return (
          <div
            key={h}
            title={title}
            className={`relative w-10 rounded border px-1 py-1 text-center ${frame}`}
          >
            <div className="font-label text-[0.55rem] uppercase leading-none tracking-widest text-chalk/75">
              {h}
            </div>
            <div className={`mt-0.5 font-display text-lg leading-none ${value}`}>
              {line ? line.display : "–"}
            </div>
            {change !== "none" && (
              <span
                aria-hidden="true"
                className={`absolute -right-0.5 -top-1 text-[0.6rem] leading-none ${value}`}
              >
                {change === "improved" ? "▲" : "▼"}
              </span>
            )}
            {change !== "none" && <span className="sr-only">{title}</span>}
          </div>
        );
      })}
    </div>
  );
}

function SkillChip({ skill, earned }: { skill: string; earned?: boolean }) {
  return (
    <span
      className={`rounded px-1.5 py-0.5 text-[0.7rem] leading-none ${
        earned
          ? "border border-gold/40 text-gold"
          : "border border-line text-parchment/80"
      }`}
      title={earned ? "Gained through play" : undefined}
    >
      {earned && "★ "}
      {skill}
    </span>
  );
}

function SppGauge({
  name,
  available,
  spp,
  nextCost,
  ready,
  delayMs,
  onDevelop,
}: {
  name: string;
  available: number;
  spp: number;
  nextCost: number;
  ready: boolean;
  delayMs: number;
  onDevelop?: () => void;
}) {
  const pct = Math.max(0, Math.min(100, Math.round((available / nextCost) * 100)));
  const bar = (
    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-surface-2 ring-1 ring-line group-hover/spp:ring-gold">
      <div
        className={`spp-fill h-full rounded-full ${ready ? "bg-gold" : "bg-blood-bright"}`}
        style={
          {
            "--spp-w": `${pct}%`,
            "--spp-delay": `${delayMs}ms`,
          } as React.CSSProperties
        }
      />
    </div>
  );

  // Editors get an actionable gauge: it opens the develop modal. Viewers get the
  // same read-only readout.
  if (onDevelop) {
    return (
      <button
        type="button"
        onClick={onDevelop}
        aria-label={`Advance ${name} — ${available} SPP available`}
        title="Spend SPP to advance"
        className="group/spp w-40 shrink-0 rounded text-left focus:outline-none focus-visible:ring-1 focus-visible:ring-gold"
      >
        <div className="flex items-baseline justify-between font-label text-[0.6rem] uppercase tracking-widest">
          <span className="text-muted group-hover/spp:text-gold">SPP</span>
          {ready ? (
            <span className="text-gold">Advance ›</span>
          ) : (
            <span className="text-muted group-hover/spp:text-gold">
              <span className="text-parchment">{available}</span>/{nextCost} ›
            </span>
          )}
        </div>
        {bar}
      </button>
    );
  }

  return (
    <div className="w-40 shrink-0" title={`${spp} career SPP`}>
      <div className="flex items-baseline justify-between font-label text-[0.6rem] uppercase tracking-widest">
        <span className="text-muted">SPP</span>
        {ready ? (
          <span className="text-gold">Ready</span>
        ) : (
          <span className="text-muted">
            <span className="text-parchment">{available}</span>/{nextCost}
          </span>
        )}
      </div>
      {bar}
    </div>
  );
}

function StatusChips({ flags }: { flags: RosterPlayer["flags"] }) {
  const chips: { label: string; tone: string }[] = [];
  if (flags.dead) chips.push({ label: "✝ Killed", tone: "border-blood-bright text-blood-bright" });
  if (flags.mng > 0)
    chips.push({ label: `Miss next ×${flags.mng}`, tone: "border-gold/40 text-gold" });
  if (flags.niggling > 0)
    chips.push({ label: `Niggling ×${flags.niggling}`, tone: "border-gold/40 text-gold" });
  for (const c of flags.reductions)
    chips.push({ label: `−${c}`, tone: "border-blood text-blood-bright" });

  return (
    <div className="mt-2 flex flex-wrap items-center gap-1">
      {chips.map((c, i) => (
        <span
          key={i}
          className={`rounded-sm border px-1.5 py-0.5 font-label text-[0.6rem] uppercase tracking-wider ${c.tone}`}
        >
          {c.label}
        </span>
      ))}
    </div>
  );
}

/* ── Develop (spend SPP) modal ──────────────────────────────────────── */

/**
 * A single D6 face. Spins through random faces while the dice are "in the air",
 * then settles on the value the SERVER rolled — the animation is decoration over
 * an authoritative result, never the source of it.
 */
function Die({ value, spinning }: { value: number; spinning: boolean }) {
  const [face, setFace] = useState(value);
  useEffect(() => {
    if (!spinning) {
      setFace(value);
      return;
    }
    const id = setInterval(() => setFace(1 + Math.floor(Math.random() * 6)), 70);
    return () => clearInterval(id);
  }, [spinning, value]);
  return (
    <span
      className={`inline-flex h-9 w-9 items-center justify-center rounded-md border border-turf-line bg-turf font-display text-xl leading-none text-chalk ${
        spinning ? "die-spin" : ""
      }`}
      aria-hidden={spinning}
    >
      {face}
    </span>
  );
}

/** One rolled offer: the dice that produced it and the skill it landed on. */
function OfferCard({
  offer,
  spinning,
  onTake,
  disabled,
}: {
  offer: PendingRoll["offers"][number];
  spinning: boolean;
  onTake: () => void;
  disabled: boolean;
}) {
  return (
    <div className="flex flex-1 flex-col items-center gap-3 rounded-lg border border-line bg-surface-2 p-4">
      <div className="flex items-center gap-2">
        <Die value={offer.d1} spinning={spinning} />
        <Die value={offer.d2} spinning={spinning} />
      </div>
      <div className="text-center">
        <div className="font-display text-xl uppercase leading-tight text-parchment">
          {spinning ? "…" : offer.skill}
        </div>
        {!spinning && (
          <div className="mt-0.5 font-label text-[0.55rem] uppercase tracking-widest text-muted">
            row {offer.row}
          </div>
        )}
      </div>
      <button
        type="button"
        onClick={onTake}
        disabled={disabled || spinning}
        className="w-full rounded bg-gold px-3 py-1.5 text-sm font-semibold text-pitch hover:bg-gold/90 disabled:opacity-40"
      >
        Take {spinning ? "it" : offer.skill}
      </button>
    </div>
  );
}

/**
 * Develop (spend SPP), including the roll ceremony for random skills.
 *
 * Chosen skills and characteristics are bought outright. A RANDOM skill instead
 * walks through: pick a category → confirm → the dice → take one of two.
 *
 * Once the dice are down the modal LOCKS: no cancel, no backdrop click, no Escape.
 * That is not merely a UI convention — the roll lives in `advancement_rolls`, so
 * a refresh (or reopening the page tomorrow) resumes this same pair of skills.
 * The only way out is to take one.
 */
function DevelopModal({
  player,
  fetcher,
  onClose,
}: {
  player: RosterPlayer | null;
  fetcher: ReturnType<typeof useFetcher<typeof action>>;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [type, setType] = useState<AdvancementType>("random_primary");
  const [value, setValue] = useState("");
  const [category, setCategory] = useState("");
  const [asking, setAsking] = useState(false);
  /** Held true briefly after the dice land so the reveal is savoured. */
  const [settling, setSettling] = useState(false);

  const dev = player?.dev ?? null;
  const pending = player?.pendingRoll ?? null;
  const busy = fetcher.state !== "idle";
  const isChar = !isSkillType(type);
  const isRandom = isRandomType(type);
  const categories = dev
    ? tierForType(type) === "primary"
      ? dev.primaryCategories
      : dev.secondaryCategories
    : [];

  // The dice are in the air while the roll is posting, and for a beat after.
  const spinning = (busy && asking) || settling;
  // Locked the moment a roll exists: the coach must take one of the two.
  const locked = pending !== null || spinning;

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (player && !dlg.open) dlg.showModal();
    else if (!player && dlg.open) dlg.close();
  }, [player]);

  // Fresh state whenever a different player is opened.
  useEffect(() => {
    setType("random_primary");
    setValue("");
    setAsking(false);
  }, [player?.id]);

  // Default the category to the player's first eligible one.
  useEffect(() => {
    setCategory(categories[0]?.code ?? "");
  }, [player?.id, type, categories.length]);

  // Let the dice visibly land rather than snapping to the answer.
  useEffect(() => {
    if (!pending) return;
    setAsking(false);
    setSettling(true);
    const id = setTimeout(() => setSettling(false), 750);
    return () => clearTimeout(id);
  }, [pending?.offers.map((o) => o.skill).join("|")]);

  // Close once an advancement is actually recorded.
  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data && "ok" in fetcher.data && fetcher.data.ok) {
      if (!("rolled" in fetcher.data)) onClose();
    }
  }, [fetcher.state, fetcher.data, onClose]);

  const options = dev
    ? isChar
      ? CHARACTERISTICS
      : skillTierOf(type) === "primary"
        ? dev.primarySkills
        : dev.secondarySkills
    : [];
  const cost = pending ? pending.sppCost : dev ? dev.costs[type] : 0;
  const affordable = dev ? cost <= dev.available : false;
  const err = fetcher.data && "error" in fetcher.data ? fetcher.data.error : null;

  function requestClose() {
    if (locked) return; // the ceremony has begun; there is no way back
    onClose();
  }

  return (
    <dialog
      ref={ref}
      onClose={requestClose}
      onCancel={(e) => {
        // Escape must not escape a roll already made.
        if (locked) e.preventDefault();
      }}
      onClick={(e) => {
        if (e.target === ref.current) requestClose();
      }}
      className="m-auto w-[min(92vw,34rem)] rounded-xl border border-line bg-surface p-0 text-parchment backdrop:bg-pitch/70 backdrop:backdrop-blur-sm"
    >
      {player && dev && (
        <div className="p-5">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="font-label text-[0.6rem] uppercase tracking-[0.2em] text-muted">
                {pending ? "The dice have spoken" : "Spend SPP"}
              </div>
              <h2 className="truncate font-display text-2xl uppercase leading-none text-parchment">
                {player.number !== null && (
                  <span className="text-muted">#{player.number} </span>
                )}
                {player.name}
              </h2>
              <div className="mt-1.5 flex items-center gap-2 text-xs">
                {player.position && (
                  <span className="uppercase tracking-wide text-muted">
                    {player.position}
                  </span>
                )}
                <RankBadge rank={player.rank} />
              </div>
            </div>
            <div className="shrink-0 text-right">
              <div className="font-display text-3xl leading-none text-gold">
                {dev.available}
              </div>
              <div className="font-label text-[0.55rem] uppercase tracking-widest text-muted">
                SPP ready
              </div>
            </div>
          </div>

          <hr className="chalk-line my-4" />

          {/* ── The reveal: two skills, take one ─────────────────────────── */}
          {(pending || spinning) && (
            <div className="space-y-4">
              <p className="text-xs text-muted">
                {pending
                  ? `${pending.categoryName} table · ${pending.sppCost} SPP. Take one — this cannot be undone.`
                  : "Rolling…"}
              </p>

              <div className="flex flex-col gap-3 sm:flex-row">
                {(pending?.offers ?? [
                  { d1: 1, d2: 1, row: 0, skill: "" },
                  { d1: 1, d2: 1, row: 0, skill: "" },
                ]).map((offer, i) => (
                  <OfferCard
                    key={`${offer.skill}-${i}`}
                    offer={offer}
                    spinning={spinning}
                    disabled={busy}
                    onTake={() => {
                      const fd = new FormData();
                      fd.set("intent", "take");
                      fd.set("playerId", player.id);
                      fd.set("value", offer.skill);
                      fetcher.submit(fd, { method: "post" });
                    }}
                  />
                ))}
              </div>

              {pending && pending.rerolls.length > 0 && (
                <ul className="space-y-0.5 text-xs text-muted">
                  {pending.rerolls.map((r, i) => (
                    <li key={i}>
                      Rolled {r.d1}·{r.d2} → {r.skill} —{" "}
                      {r.reason === "owned" ? "already has it" : "duplicate"}, re-rolled.
                    </li>
                  ))}
                </ul>
              )}

              {err && (
                <p className="rounded border border-blood/50 bg-blood/10 px-3 py-2 text-sm text-blood-bright">
                  {err}
                </p>
              )}
            </div>
          )}

          {/* ── Are you sure? ────────────────────────────────────────────── */}
          {!pending && !spinning && asking && (
            <div className="space-y-4 rounded-lg border border-gold/40 bg-gold/5 p-4">
              <div>
                <div className="font-display text-sm uppercase tracking-wide text-gold">
                  {isRandom ? "Roll the dice?" : "Spend the SPP?"}
                </div>
                <p className="mt-1 text-sm text-muted">
                  {isRandom ? (
                    <>
                      {cost} SPP on a random{" "}
                      {tierForType(type) === "primary" ? "primary" : "secondary"} skill from
                      the{" "}
                      <strong className="text-parchment">
                        {categories.find((c) => c.code === category)?.name ?? "—"}
                      </strong>{" "}
                      table. Once the dice land you must take one of the two results — you
                      will not be able to back out.
                    </>
                  ) : (
                    <>
                      This spends <strong className="text-parchment">{cost} SPP</strong> of
                      the {dev.available} available on{" "}
                      <strong className="text-parchment">
                        {isChar ? `+1 ${value}` : value}
                      </strong>
                      , permanently raising this player's value. SPP already spent cannot
                      be reclaimed.
                    </>
                  )}
                </p>
              </div>
              {err && (
                <p className="rounded border border-blood/50 bg-blood/10 px-3 py-2 text-sm text-blood-bright">
                  {err}
                </p>
              )}
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAsking(false)}
                  className="rounded border border-line px-3 py-1.5 text-sm hover:border-gold hover:text-gold"
                >
                  Not yet
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const fd = new FormData();
                    fd.set("playerId", player.id);
                    if (isRandom) {
                      fd.set("intent", "roll");
                      fd.set("advType", type);
                      fd.set("category", category);
                    } else {
                      fd.set("intent", "develop");
                      fd.set("advType", type);
                      fd.set("value", value);
                    }
                    fetcher.submit(fd, { method: "post" });
                  }}
                  className="rounded bg-gold px-4 py-1.5 text-sm font-semibold text-pitch hover:bg-gold/90"
                >
                  {isRandom ? "Roll the dice" : `Spend ${cost} SPP`}
                </button>
              </div>
            </div>
          )}

          {/* ── Pick what to buy ─────────────────────────────────────────── */}
          {!pending && !spinning && !asking && (
            <fetcher.Form method="post" className="space-y-4">
              <input type="hidden" name="intent" value="develop" />
              <input type="hidden" name="playerId" value={player.id} />

              <label className="block">
                <span className="font-label text-[0.65rem] uppercase tracking-widest text-muted">
                  Advancement
                </span>
                <select
                  name="advType"
                  value={type}
                  onChange={(e) => {
                    setType(e.target.value as AdvancementType);
                    setValue("");
                  }}
                  className="mt-1 w-full rounded border border-line bg-surface-2 px-3 py-2 text-sm text-parchment focus:border-gold focus:outline-none"
                >
                  {ADV_TYPES.map((o) => (
                    <option
                      key={o.key}
                      value={o.key}
                      disabled={dev.costs[o.key] > dev.available}
                    >
                      {o.label} · {dev.costs[o.key]} SPP
                    </option>
                  ))}
                </select>
              </label>

              {isRandom ? (
                <label className="block">
                  <span className="font-label text-[0.65rem] uppercase tracking-widest text-muted">
                    Roll on which table
                  </span>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="mt-1 w-full rounded border border-line bg-surface-2 px-3 py-2 text-sm text-parchment focus:border-gold focus:outline-none"
                  >
                    {categories.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <label className="block">
                  <span className="font-label text-[0.65rem] uppercase tracking-widest text-muted">
                    {isChar ? "Characteristic to raise" : "Skill to choose"}
                  </span>
                  <select
                    name="value"
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    className="mt-1 w-full rounded border border-line bg-surface-2 px-3 py-2 text-sm text-parchment focus:border-gold focus:outline-none"
                  >
                    <option value="">
                      {isChar ? "Pick a characteristic…" : "Pick a skill…"}
                    </option>
                    {options.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <p className="text-xs text-muted">
                {isRandom
                  ? "Two rolls, keep one."
                  : "Each advancement costs more than the last."}
              </p>

              {err && (
                <p className="rounded border border-blood/50 bg-blood/10 px-3 py-2 text-sm text-blood-bright">
                  {err}
                </p>
              )}

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded border border-line px-3 py-1.5 text-sm hover:border-gold hover:text-gold"
                >
                  Cancel
                </button>
                {isRandom ? (
                  <button
                    type="button"
                    disabled={!affordable || !category || busy}
                    onClick={() => setAsking(true)}
                    title={!affordable ? `Needs ${cost} SPP` : undefined}
                    className="rounded bg-gold px-4 py-1.5 text-sm font-semibold text-pitch hover:bg-gold/90 disabled:opacity-40"
                  >
                    Confirm · {cost} SPP
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!affordable || value === "" || busy}
                    title={!affordable ? `Needs ${cost} SPP` : undefined}
                    onClick={() => setAsking(true)}
                    className="rounded bg-gold px-4 py-1.5 text-sm font-semibold text-pitch hover:bg-gold/90 disabled:opacity-40"
                  >
                    {busy ? "Confirming…" : `Confirm · ${cost} SPP`}
                  </button>
                )}
              </div>
            </fetcher.Form>
          )}
        </div>
      )}
    </dialog>
  );
}
