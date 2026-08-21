import { Form, Link, data, redirect, useSearchParams } from "react-router";
import { and, eq, isNull } from "drizzle-orm";

import type { Route } from "./+types/team-manage";
import { ConfirmButton } from "~/components/confirm-button.tsx";
import { canEditTeamRoster } from "~/lib/authz/authz.ts";
import { requireAuthContext } from "~/lib/authz/guards.server.ts";
import { getDb } from "~/lib/db/index.ts";
import { players, teams } from "~/lib/db/schema.ts";
import { requireFlag } from "~/lib/flags.server.ts";
import { resolveTeamDef } from "~/lib/roster-provider.server.ts";
import { toEngineTeamDef } from "~/lib/rosters.ts";
import { availableSkills } from "~/lib/skills.ts";
import { buildAdvancement } from "~/lib/postgame/report.ts";
import { nextPlayerNumber, playerLabel } from "~/lib/players.ts";
import {
  countSpecialists,
  isSkillType,
  rulesetFor,
  skillTierOf,
  type AdvancementType,
  type Characteristic,
} from "~/lib/rules/index.ts";
import {
  canHire,
  rerollPurchaseCost,
  staffCostsFor,
} from "~/lib/roster-management.ts";
import { gamesPlayedBy, leaguesForStyle } from "~/lib/eternal.server.ts";
import { competitions } from "~/lib/db/schema.ts";

/** Advancement types offered by the develop-players picker (matches the wizard). */
const ADV_TYPES: { key: AdvancementType; label: string }[] = [
  { key: "random_primary", label: "Random primary" },
  { key: "chosen_primary", label: "Chosen primary" },
  { key: "random_secondary", label: "Random secondary" },
  { key: "chosen_secondary", label: "Chosen secondary" },
  { key: "characteristic", label: "Characteristic" },
];
const ADV_TYPE_SET = new Set<string>(ADV_TYPES.map((t) => t.key));
const CHARACTERISTICS: Characteristic[] = ["MA", "ST", "AG", "PA", "AV"];

/**
 * "a Gutter Runner" but "an Ogre". Naive on purpose — these are roster names,
 * a closed set of a few hundred, and none of them is a "hour" or a "unicorn".
 */
function article(name: string): string {
  return /^[aeiou]/i.test(name) ? "an" : "a";
}

export function meta(_: Route.MetaArgs) {
  return [{ title: "Manage team — BB Leagues" }];
}

async function load(env: Env, id: string, request: Request) {
  const db = getDb(env);
  await requireFlag("rosterManagement", env, db);
  const team = await db.query.teams.findFirst({ where: eq(teams.id, id) });
  if (!team) throw data("Team not found.", { status: 404 });
  const { user, ctx } = await requireAuthContext(request, env);
  // Owner, admin, or a commissioner of the team's competition may edit the roster.
  const teamCompetitionIds = team.competitionId ? [team.competitionId] : [];
  if (!canEditTeamRoster(ctx, { ownerId: team.ownerId, competitionId: team.competitionId }, teamCompetitionIds)) {
    throw new Response("Forbidden", { status: 403 });
  }
  // Fired players are kept (see players.firedAt) but are off the roster: they
  // free their shirt number and their slot against the size and positional
  // caps, exactly as they did when firing deleted the row.
  const roster = await db
    .select()
    .from(players)
    .where(and(eq(players.teamId, team.id), isNull(players.firedAt)));
  // Resolve the roster definition (vendored OR custom CMS roster) so skill access
  // (primary/secondary categories) works for the develop-players picker too.
  const def = await resolveTeamDef(db, team.teamDefName);
  return { db, team, roster, def, actorId: user.id };
}

export async function loader({ params, request, context }: Route.LoaderArgs) {
  const { db, team, roster, def } = await load(context.cloudflare.env, params.id, request);
  const engine = def ? toEngineTeamDef(def) : null;
  // Every limit and price on this screen comes from the team's own ruleset, so
  // a Sevens side is managed under Sevens rules (11-player cap, four
  // non-Linemen, dearer staff, and no buying re-rolls after the draft).
  const ruleset = rulesetFor(team.style);
  const staffCosts = staffCostsFor(ruleset);
  // A team belongs to one league or to none, and may only ever join a league
  // that plays its game.
  const joinable = await leaguesForStyle(db, team.style);
  // A team that has played is pinned to the ladder its record is on, so the
  // control below explains itself rather than refusing on submit.
  const leaguePinned = (await gamesPlayedBy(db, team.id)) > 0;
  const currentLeague = team.competitionId
    ? (await db.query.competitions.findFirst({
        where: eq(competitions.id, team.competitionId),
      })) ?? null
    : null;
  const countByPos: Record<string, number> = {};
  for (const p of roster) countByPos[p.positionName] = (countByPos[p.positionName] ?? 0) + 1;

  const positions = (engine?.players ?? []).map((p) => {
    const check = canHire(
      engine!.players,
      countByPos,
      roster.length,
      team.treasury,
      p.name,
      ruleset,
      engine!.bigGuyLimit,
    );
    return {
      name: p.name,
      cost: p.cost,
      have: countByPos[p.name] ?? 0,
      max: p.qty_max,
      canHire: check.ok,
      why: check.error ?? "",
    };
  });

  return {
    id: team.id,
    name: team.displayName,
    treasury: team.treasury,
    rerolls: team.rerolls,
    maxRerolls: ruleset.maxRerolls,
    // null ⇒ this style forbids buying re-rolls after the draft (Sevens).
    rerollCost: rerollPurchaseCost(def?.reroll_cost ?? 0, ruleset),
    apothecaryAllowed: def?.apothecary ?? false,
    apothecary: team.apothecary,
    assistantCoaches: team.assistantCoaches,
    cheerleaders: team.cheerleaders,
    staffCosts,
    style: team.style,
    styleLabel: ruleset.label,
    // The cap on players who are not Linemen binds between games too, and the
    // hire list shows the roster's own names, which do not say which position
    // is the Lineman. Null for a style with no such cap.
    maxSpecialists: ruleset.maxNonLinemen,
    specialists: countSpecialists(
      engine?.players ?? [],
      (p) => countByPos[p.name] ?? 0,
    ),
    league: currentLeague ? { id: currentLeague.id, name: currentLeague.name } : null,
    joinable: joinable.map((l) => ({ id: l.id, name: l.name })),
    leaguePinned,
    retired: team.retired,
    positions,
    roster: roster.map((p) => ({
      id: p.id,
      name: playerLabel(p),
      // Unnamed players already read as their position; do not repeat it.
      position: p.name ? p.positionName : null,
      // What firing them would destroy — worth spelling out before it happens.
      spp: p.spp,
      advancements: p.advancements.length,
      skills: p.advancements.filter((a) => a.kind === "skill").map((a) => a.value),
    })),
  };
}

export async function action({ params, request, context }: Route.ActionArgs) {
  const { db, team, roster, def, actorId } = await load(context.cloudflare.env, params.id, request);
  const ruleset = rulesetFor(team.style);
  const engine = def ? toEngineTeamDef(def) : null;
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const back = redirect(`/teams/${team.id}/manage`);

  if (intent === "hire" && engine) {
    const positionName = String(form.get("positionName") ?? "");
    const countByPos: Record<string, number> = {};
    for (const p of roster) countByPos[p.positionName] = (countByPos[p.positionName] ?? 0) + 1;
    // The ruleset and the Big Guy cap belong here too: this is the
    // authoritative check, and the disabled button in the loader is only a
    // courtesy. Without them a Sevens side was hired against 11s limits.
    const check = canHire(
      engine.players,
      countByPos,
      roster.length,
      team.treasury,
      positionName,
      ruleset,
      engine.bigGuyLimit,
    );
    if (!check.ok) return { error: check.error };
    const pos = engine.players.find((p) => p.name === positionName || p.position === positionName)!;
    // Take the lowest free shirt, so a hire fills the gap a fired player left.
    const number = nextPlayerNumber(roster.map((p) => p.number));
    await db.batch([
      db.insert(players).values({ teamId: team.id, positionName: pos.name, baseCost: pos.cost, number }),
      db.update(teams).set({ treasury: team.treasury - pos.cost, updatedAt: new Date() }).where(eq(teams.id, team.id)),
    ]);
    return back;
  }

  if (intent === "develop") {
    const playerId = String(form.get("playerId") ?? "");
    const type = String(form.get("advType") ?? "") as AdvancementType;
    const value = String(form.get("value") ?? "").trim();
    const player = roster.find((p) => p.id === playerId);
    if (!player) return { error: "No such player." };
    if (!ADV_TYPE_SET.has(type)) return { error: "Invalid advancement type." };
    if (!value) return { error: "Pick a skill or characteristic to gain." };

    // Server-authoritative legality: the picked value must be a real option for
    // THIS player — a characteristic, or an available skill in the right category
    // (not already owned). Never trust the client's option list.
    if (isSkillType(type)) {
      const pdef = def?.players.find(
        (pp) => pp.name === player.positionName || pp.position === player.positionName,
      );
      const owned = [
        ...(pdef?.skills ?? []),
        ...player.advancements.filter((a) => a.kind === "skill").map((a) => a.value),
      ];
      const access = { primary: pdef?.primary ?? [], secondary: pdef?.secondary ?? [], owned };
      if (!availableSkills(access, skillTierOf(type)).includes(value)) {
        return { error: "That skill isn't available to this player." };
      }
    } else if (!(CHARACTERISTICS as string[]).includes(value)) {
      return { error: "Unknown characteristic." };
    }

    // Affordability + record built by the SAME pure helper the wizard uses. SPP is
    // a career total that never decreases — spending it just records the
    // advancement (raising CTV); available SPP is derived from advancements spent.
    const spent = player.advancements.reduce((s, a) => s + a.sppCost, 0);
    const available = player.spp - spent;
    const advNumber = player.advancements.length + 1;
    const built = buildAdvancement(type, value, advNumber, available);
    if ("error" in built) return { error: `This player ${built.error}.` };

    await db
      .update(players)
      .set({ advancements: [...player.advancements, built.advancement], updatedAt: new Date() })
      .where(eq(players.id, playerId));
    return back;
  }

  if (intent === "fire") {
    const playerId = String(form.get("playerId") ?? "");
    if (!roster.some((p) => p.id === playerId)) return { error: "No such player." };
    // Kept, not deleted, and stamped with who did it and when: a firing is the
    // one roster action that destroys a career, and deleting the row took the
    // player's appearances with it. No refund, as before.
    await db
      .update(players)
      .set({ firedAt: new Date(), firedById: actorId, updatedAt: new Date() })
      .where(eq(players.id, playerId));
    return back;
  }

  // Joining/leaving a league posts to /teams/:id/league instead — the same
  // endpoint the ladder and the team page use, so the "may this team move"
  // rules cannot differ between screens.
  //
  // Retirement is how a team leaves a league that never ends: it keeps every
  // game and player it ever had, but drops off the ladder and out of challenges.
  if (intent === "retire" || intent === "unretire") {
    await db
      .update(teams)
      .set({ retired: intent === "retire", updatedAt: new Date() })
      .where(eq(teams.id, team.id));
    return back;
  }

  if (intent === "buy-reroll") {
    const cost = rerollPurchaseCost(def?.reroll_cost ?? 0, ruleset);
    if (cost === null) {
      return {
        error: `A ${ruleset.label} team cannot buy team re-rolls after the draft.`,
      };
    }
    if (team.rerolls >= ruleset.maxRerolls) {
      return { error: `Max ${ruleset.maxRerolls} re-rolls.` };
    }
    if (team.treasury < cost) return { error: "Not enough treasury." };
    await db.update(teams).set({ rerolls: team.rerolls + 1, treasury: team.treasury - cost, updatedAt: new Date() }).where(eq(teams.id, team.id));
    return back;
  }

  const staffCosts = staffCostsFor(ruleset);
  const staffBuy: Record<string, { col: "assistantCoaches" | "cheerleaders" | "apothecary"; cost: number }> = {
    "buy-coach": { col: "assistantCoaches", cost: staffCosts.assistantCoach },
    "buy-cheerleader": { col: "cheerleaders", cost: staffCosts.cheerleader },
    "buy-apothecary": { col: "apothecary", cost: staffCosts.apothecary },
  };
  const buy = staffBuy[intent];
  if (buy) {
    if (buy.col === "apothecary") {
      if (!def?.apothecary) return { error: "This team can't take an apothecary." };
      if (team.apothecary) return { error: "Already have an apothecary." };
      if (team.treasury < buy.cost) return { error: "Not enough treasury." };
      await db.update(teams).set({ apothecary: true, treasury: team.treasury - buy.cost, updatedAt: new Date() }).where(eq(teams.id, team.id));
      return back;
    }
    if (team.treasury < buy.cost) return { error: "Not enough treasury." };
    const current = buy.col === "assistantCoaches" ? team.assistantCoaches : team.cheerleaders;
    await db.update(teams).set({ [buy.col]: current + 1, treasury: team.treasury - buy.cost, updatedAt: new Date() }).where(eq(teams.id, team.id));
    return back;
  }

  return { error: "Unknown action." };
}

function gp(n: number) {
  return `${n.toLocaleString()} gp`;
}

export default function TeamManage({ loaderData, actionData }: Route.ComponentProps) {
  const joinError = useSearchParams()[0].get("joinError");
  const d = loaderData;
  return (
    <div className="space-y-6">
      <Link to={`/teams/${d.id}`} className="text-sm text-muted hover:text-gold">← {d.name}</Link>
      <h1 className="text-2xl font-bold text-blood-bright">Manage {d.name}</h1>
      <p className="text-sm text-muted">Treasury: <strong className="text-gold">{gp(d.treasury)}</strong></p>
      {actionData?.error && <p className="rounded border border-blood/50 bg-blood/10 px-3 py-2 text-sm text-blood-bright">{actionData.error}</p>}

      <section>
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Hire players</h2>
          {d.maxSpecialists !== null && (
            <span
              className={`text-xs ${
                d.specialists >= d.maxSpecialists ? "text-blood-bright" : "text-muted"
              }`}
            >
              Specialists {d.specialists}/{d.maxSpecialists}
            </span>
          )}
        </div>
        <div className="space-y-1 text-sm">
          {d.positions.map((p) => (
            <div key={p.name} className="flex items-center justify-between gap-2">
              {/* The roster's own name for the position, not the engine's
                  category: a coach hires a Gutter Runner, never a "Runner". */}
              <span>{p.name} — {gp(p.cost)} · {p.have}/{p.max}</span>
              <Form method="post">
                <input type="hidden" name="intent" value="hire" />
                <input type="hidden" name="positionName" value={p.name} />
                <ConfirmButton
                  label="Hire"
                  disabled={!p.canHire}
                  hint={p.why}
                  className="rounded border border-line px-2 py-0.5 text-xs hover:border-gold disabled:opacity-40"
                  title={`Hire ${article(p.name)} ${p.name}?`}
                  body={
                    <>
                      This pays <strong className="text-parchment">{gp(p.cost)}</strong> from
                      a treasury of {gp(d.treasury)}, leaving{" "}
                      <strong className="text-parchment">{gp(d.treasury - p.cost)}</strong>.
                      The new player joins as a rookie with no SPP.
                    </>
                  }
                  confirmLabel={`Hire for ${gp(p.cost)}`}
                />
              </Form>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">Current roster (fire = no refund)</h2>
        <ul className="space-y-1 text-sm">
          {d.roster.map((p) => (
            <li key={p.id} className="flex items-center justify-between">
              <span>{p.name}{p.position && <span className="text-muted"> ({p.position})</span>}</span>
              <Form method="post"><input type="hidden" name="intent" value="fire" /><input type="hidden" name="playerId" value={p.id} />
                <ConfirmButton
                  label="fire"
                  tone="danger"
                  className="text-xs text-muted hover:text-blood-bright"
                  title={`Fire ${p.name}?`}
                  body={
                    <>
                      {p.advancements > 0 ? (
                        <>
                          They leave with{" "}
                          <strong className="text-parchment">
                            {p.advancements} advancement{p.advancements > 1 ? "s" : ""}
                          </strong>
                          {p.skills.length > 0 && <> ({p.skills.join(", ")})</>} and{" "}
                          {p.spp} career SPP. That progress cannot be recovered.
                        </>
                      ) : (
                        <>They carry {p.spp} career SPP, which is lost with them.</>
                      )}{" "}
                      There is <strong className="text-parchment">no refund</strong>, and
                      firing cannot be undone.
                    </>
                  }
                  confirmLabel="Fire player"
                />
              </Form>
            </li>
          ))}
        </ul>
      </section>

      <p className="rounded border border-line bg-surface px-3 py-2 text-xs text-muted">
        Developing players (spend SPP) now lives on the{" "}
        <Link to={`/teams/${d.id}`} className="text-gold hover:underline">
          team page
        </Link>{" "}
        — open a player's SPP gauge to advance them.
      </p>

      <section className="rounded-lg border border-line bg-surface p-4">
        <h2 className="font-label text-sm uppercase tracking-widest text-muted">
          League
        </h2>
        <p className="mt-1 text-sm text-muted">
          {d.league ? (
            <span className="text-parchment">{d.league.name}</span>
          ) : (
            <>No league. Join one to be challenged.</>
          )}
        </p>
        {joinError && (
          <p className="mt-2 rounded border border-blood/50 bg-blood/10 px-3 py-2 text-sm text-blood-bright">
            {joinError}
          </p>
        )}
        <Form
          method="post"
          action={`/teams/${d.id}/league`}
          className="mt-3 flex flex-wrap items-center gap-2"
        >
          <input type="hidden" name="redirectTo" value={`/teams/${d.id}/manage`} />
          <select
            name="leagueId"
            defaultValue={d.league?.id ?? ""}
            className="rounded border border-line bg-surface px-2 py-1 text-sm"
          >
            <option value="">No league</option>
            {d.joinable.map((l) => (
              <option key={l.id} value={l.id}>{l.name}</option>
            ))}
          </select>
          <button className="rounded border border-line px-3 py-1 text-sm hover:border-gold hover:text-gold">
            Save league
          </button>
          <span className="text-xs text-muted">
            {d.leaguePinned
              ? "Fixed: its record belongs to this ladder. Retire it to leave."
              : `${d.styleLabel} leagues only.`}
          </span>
        </Form>
      </section>

      <section className="flex flex-wrap gap-2 text-sm">
        {d.rerollCost === null ? (
          <p className="rounded border border-line px-3 py-1 text-xs text-muted">
            Re-rolls: {d.rerolls}/{d.maxRerolls} — a {d.styleLabel} team cannot
            buy more after the draft.
          </p>
        ) : (
          <Form method="post"><input type="hidden" name="intent" value="buy-reroll" />
            <ConfirmButton
              label={`Buy re-roll (${gp(d.rerollCost)}) · ${d.rerolls}/${d.maxRerolls}`}
              className="rounded border border-line px-3 py-1 hover:border-gold hover:text-gold"
              title="Buy a team re-roll?"
              body={
                <>
                  <strong className="text-parchment">{gp(d.rerollCost)}</strong>{" "}
                  (double, after the draft), leaving{" "}
                  <strong className="text-parchment">{gp(d.treasury - d.rerollCost)}</strong>.
                </>
              }
              confirmLabel={`Buy for ${gp(d.rerollCost)}`}
            />
          </Form>
        )}
        <Form method="post"><input type="hidden" name="intent" value="buy-coach" />
          <ConfirmButton
            label={`Assistant coach (${gp(d.staffCosts.assistantCoach)}) · ${d.assistantCoaches}`}
            className="rounded border border-line px-3 py-1 hover:border-gold hover:text-gold"
            title="Hire an assistant coach?"
            body={
              <>
                This pays <strong className="text-parchment">{gp(d.staffCosts.assistantCoach)}</strong>,
                leaving{" "}
                <strong className="text-parchment">{gp(d.treasury - d.staffCosts.assistantCoach)}</strong>{" "}
                in the treasury. Staff add to your Team Value.
              </>
            }
            confirmLabel={`Hire for ${gp(d.staffCosts.assistantCoach)}`}
          />
        </Form>
        <Form method="post"><input type="hidden" name="intent" value="buy-cheerleader" />
          <ConfirmButton
            label={`Cheerleader (${gp(d.staffCosts.cheerleader)}) · ${d.cheerleaders}`}
            className="rounded border border-line px-3 py-1 hover:border-gold hover:text-gold"
            title="Hire a cheerleader?"
            body={
              <>
                This pays <strong className="text-parchment">{gp(d.staffCosts.cheerleader)}</strong>,
                leaving{" "}
                <strong className="text-parchment">{gp(d.treasury - d.staffCosts.cheerleader)}</strong>{" "}
                in the treasury. Staff add to your Team Value.
              </>
            }
            confirmLabel={`Hire for ${gp(d.staffCosts.cheerleader)}`}
          />
        </Form>
        {d.apothecaryAllowed && !d.apothecary && (
          <Form method="post"><input type="hidden" name="intent" value="buy-apothecary" />
            <ConfirmButton
              label={`Apothecary (${gp(d.staffCosts.apothecary)})`}
              className="rounded border border-line px-3 py-1 hover:border-gold hover:text-gold"
              title="Hire an apothecary?"
              body={
                <>
                  This pays <strong className="text-parchment">{gp(d.staffCosts.apothecary)}</strong>,
                  leaving{" "}
                  <strong className="text-parchment">{gp(d.treasury - d.staffCosts.apothecary)}</strong>.
                  An apothecary can save a player from a lasting injury once per game.
                </>
              }
              confirmLabel={`Hire for ${gp(d.staffCosts.apothecary)}`}
            />
          </Form>
        )}
      </section>

      <section className="rounded border border-line bg-surface px-3 py-3">
        <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-muted">
          {d.retired ? "Retired" : "Retirement"}
        </h2>
        <p className="mb-2 text-xs text-muted">
          {d.retired
            ? "Off the ladder. History kept."
            : "Takes the team off the ladder. History kept, and reversible."}
        </p>
        <Form method="post">
          <input type="hidden" name="intent" value={d.retired ? "unretire" : "retire"} />
          <ConfirmButton
            label={d.retired ? "Bring the team back" : "Retire this team"}
            tone={d.retired ? "default" : "danger"}
            className="rounded border border-line px-3 py-1 text-sm hover:border-gold hover:text-gold"
            title={d.retired ? `Bring ${d.name} back?` : `Retire ${d.name}?`}
            body={
              d.retired ? (
                <>The team rejoins the ladder.</>
              ) : (
                <>Drops off the ladder. History kept, and reversible.</>
              )
            }
            confirmLabel={d.retired ? "Bring them back" : "Retire team"}
          />
        </Form>
      </section>
    </div>
  );
}
