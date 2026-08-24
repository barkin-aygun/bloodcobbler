import { useMemo, useState } from "react";
import { Form, Link, redirect } from "react-router";

import type { Route } from "./+types/team-new";
import { DedicatedFansInput } from "~/components/dedicated-fans-input.tsx";
import { getTeam, listTeamNames } from "~/data/schema.ts";
import { toEngineTeamDef } from "~/lib/rosters.ts";
import {
  countSpecialists,
  isLineman,
  rulesetFor,
  toTeamStyle,
  validateDraft,
  type DraftSelection,
  type DraftEquipment,
} from "~/lib/rules/index.ts";
import { getDb } from "~/lib/db/index.ts";
import { insertGroups, type Stmt } from "~/lib/db/bulk.ts";
import { players, teams } from "~/lib/db/schema.ts";
import { requireUser } from "~/lib/authz/guards.server.ts";
import {
  leaguesForStyle,
  resolveJoinableLeague,
  preferredLeague,
} from "~/lib/eternal.server.ts";
import { randomName, randomNames } from "~/lib/names.ts";
import { sequentialNumbers } from "~/lib/players.ts";
import { resolveField } from "~/lib/forms.ts";
import { isEnabled } from "~/lib/flags.ts";
import { flagOverrides } from "~/lib/flags.server.ts";
import { customRosterNames, resolveTeamDef } from "~/lib/roster-provider.server.ts";

export function meta(_: Route.MetaArgs) {
  return [{ title: "New team — BB Leagues" }];
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  await requireUser(request, env); // players may create their own teams
  const db = getDb(env);
  const url = new URL(request.url);
  const teamName = url.searchParams.get("team");
  // The GAME is the coach's first decision: it sets the budget, the roster
  // limits and — later — which leagues the team may ever join. It defaults to
  // whatever league the coach came from, because that is usually why the
  // coach is here, but they are free to build the other game and take the team
  // elsewhere.
  const hostLeague = await preferredLeague(db, request);
  const style = toTeamStyle(url.searchParams.get("style") ?? hostLeague?.style);
  const ruleset = rulesetFor(style);
  // Only leagues that play this game can be joined; "none" is always allowed.
  const joinable = await leaguesForStyle(db, style);
  // Custom rosters (roster CMS) are selectable when the flag is on.
  const rosterCmsOn = isEnabled("rosterCms", env as unknown as Record<string, unknown>, await flagOverrides(db));
  const customNames = rosterCmsOn ? await customRosterNames(db) : [];
  const def = teamName ? await resolveTeamDef(db, teamName) : null;
  return {
    teamNames: listTeamNames(),
    customNames,
    selectedTeam: def ? toEngineTeamDef(def) : null,
    style,
    ruleset,
    budget: ruleset.draftBudget,
    joinable: joinable.map((l) => ({ id: l.id, name: l.name })),
    // Preselect the league of the host we are on, when it plays this game.
    defaultLeagueId: hostLeague?.style === style ? hostLeague.id : "",
    // The league arrived in the URL (a coach who clicked "Draft a team" on a
    // ladder). Changing the game below re-submits this form, so the league has
    // to ride along or the choice is silently lost.
    leagueSlug: hostLeague?.slug ?? "",
    teamDefaultName: randomName("team"),
    playerNameDefaults: randomNames("player", 32),
  };
}

function parseDraft(form: FormData) {
  // Each position is rendered twice — a desktop table and a mobile stepper
  // list, one hidden by CSS — so the form carries every count twice. The two
  // inputs share one state and always agree, so the duplicates are collapsed
  // (the max is taken defensively) rather than summed into an over-draft.
  const byPosition = new Map<string, number>();
  for (const [key, value] of form.entries()) {
    if (key.startsWith("count:")) {
      const count = Number(value);
      if (count > 0) {
        const positionName = key.slice("count:".length);
        byPosition.set(
          positionName,
          Math.max(byPosition.get(positionName) ?? 0, count),
        );
      }
    }
  }
  const selections: DraftSelection[] = [...byPosition.entries()].map(
    ([positionName, count]) => ({ positionName, count }),
  );
  const equipment: DraftEquipment = {
    rerolls: Number(form.get("rerolls") ?? 0),
    assistantCoaches: Number(form.get("assistantCoaches") ?? 0),
    cheerleaders: Number(form.get("cheerleaders") ?? 0),
    apothecary: form.get("apothecary") === "on",
    dedicatedFans: Number(form.get("dedicatedFans") ?? 1),
  };
  return { selections, equipment };
}

export async function action({ request, context }: Route.ActionArgs) {
  const env = context.cloudflare.env;
  const user = await requireUser(request, env);
  const form = await request.formData();

  const teamName = String(form.get("team") ?? "");
  // Sticky placeholder: blank name accepts the shown default (carried hidden).
  const displayName = resolveField(form, "displayName");
  const teamDef = await resolveTeamDef(getDb(env), teamName);
  if (!teamDef) return { errors: ["Pick a team to draft."], ok: false };
  if (!displayName) return { errors: ["Give your team a name."], ok: false };

  const def = toEngineTeamDef(teamDef);
  const { selections, equipment } = parseDraft(form);
  const db = getDb(env);
  const style = toTeamStyle(form.get("style"));

  // A team may join no league at all — that is a normal state, not a missing
  // value. When it does join one, the game must match: this is the check that
  // keeps a Sevens side off an eleven-a-side ladder.
  const { league, error: leagueError } = await resolveJoinableLeague(
    db,
    String(form.get("leagueId") ?? "") || null,
    style,
  );
  if (leagueError) return { errors: [leagueError], ok: false };

  // Authoritative, server-side legality + budget check (never trust the client).
  const result = validateDraft(def, selections, equipment, rulesetFor(style));
  if (!result.ok) return { errors: result.errors, ok: false };
  const insertedTeam = await db
    .insert(teams)
    .values({
      ownerId: user.id,
      teamDefName: teamDef.name,
      displayName,
      mode: "league",
      style,
      competitionId: league?.id ?? null,
      treasury: result.treasury,
      rerolls: equipment.rerolls,
      assistantCoaches: equipment.assistantCoaches,
      cheerleaders: equipment.cheerleaders,
      apothecary: equipment.apothecary,
      dedicatedFans: equipment.dedicatedFans,
      // A fresh draft has no advancements, so its CTV-relevant spend IS its
      // starting CTV. (Taken from the validated draft so custom rosters price
      // re-rolls right; Dedicated Fans are excluded — bought with gold, never
      // on a roster.)
      foundedCtv: result.ctv,
    })
    .returning();
  const team = insertedTeam[0]!;

  const rows = selections.flatMap((sel) => {
    const pos = def.players.find(
      (p) => p.name === sel.positionName || p.position === sel.positionName,
    );
    if (!pos) return [];
    return Array.from({ length: sel.count }, (_, i) => {
      // Each player's name is a sticky placeholder too (blank → shown default).
      const name = resolveField(form, `pname:${sel.positionName}:${i}`);
      return {
        teamId: team.id,
        positionName: pos.name,
        baseCost: pos.cost,
        name: name || null,
      };
    });
  });
  // Shirt numbers are part of a player's identity everywhere they are shown, so
  // a fresh squad is numbered 1..n in roster order.
  const numbers = sequentialNumbers(rows.length);
  // Split across statements: one INSERT for a whole squad exceeds D1's
  // bound-parameter cap once the squad is big enough.
  const groups = insertGroups(
    players,
    rows.map((r, i) => ({ ...r, number: numbers[i]! })),
  );
  if (groups.length) {
    const stmts: Stmt[] = groups.map((g) => db.insert(players).values(g));
    await db.batch(stmts as [Stmt, ...Stmt[]]);
  }

  throw redirect(`/teams/${team.id}`);
}

export default function TeamNew({ loaderData, actionData }: Route.ComponentProps) {
  const {
    teamNames,
    customNames,
    selectedTeam,
    style,
    ruleset,
    budget,
    joinable,
    defaultLeagueId,
    teamDefaultName,
    playerNameDefaults,
    leagueSlug,
  } = loaderData;
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [equip, setEquip] = useState({
    rerolls: 0,
    assistantCoaches: 0,
    cheerleaders: 0,
    apothecary: false,
    dedicatedFans: 1,
  });
  // Reshuffle overrides the loader's team-name suggestion (both the shown
  // placeholder and the hidden default move together, so no drift on submit).
  const [teamNameOverride, setTeamNameOverride] = useState<string | null>(null);
  const teamDefault = teamNameOverride ?? teamDefaultName;

  // Flatten the chosen roster into individual players, each with a distinct
  // suggested name from the loader pool.
  const rostered = useMemo(() => {
    if (!selectedTeam) return [];
    const list: { posName: string; idx: number; def: string }[] = [];
    let g = 0;
    for (const p of selectedTeam.players) {
      const n = counts[p.name] ?? 0;
      for (let i = 0; i < n; i++) {
        list.push({
          posName: p.name,
          idx: i,
          def: playerNameDefaults[g % playerNameDefaults.length]!,
        });
        g++;
      }
    }
    return list;
  }, [selectedTeam, counts, playerNameDefaults]);

  // Live, client-side legality/budget preview using the same pure rules engine
  // the server uses authoritatively on submit.
  const preview = useMemo(() => {
    if (!selectedTeam) return null;
    const selections: DraftSelection[] = Object.entries(counts)
      .filter(([, c]) => c > 0)
      .map(([positionName, count]) => ({ positionName, count }));
    return validateDraft(selectedTeam, selections, equip, ruleset, budget);
  }, [selectedTeam, counts, equip, ruleset, budget]);

  const specialists = useMemo(
    () =>
      selectedTeam
        ? countSpecialists(selectedTeam.players, (p) => counts[p.name] ?? 0)
        : 0,
    [selectedTeam, counts],
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-blood-bright">Draft a new team</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Spend the {budget.toLocaleString()} gp {ruleset.label} starting budget
          on a rookie squad, then develop it game by game.{" "}
          <Link to="/teams/register" className="text-gold hover:underline">
            Already have a developed team?
          </Link>
        </p>
      </div>

      <Form method="get" className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="league" value={leagueSlug} />
        <label className="text-sm">
          <span className="block text-muted">Game</span>
          <select
            name="style"
            defaultValue={style}
            className="mt-1 rounded border border-line bg-surface px-3 py-2"
          >
            <option value="elevens">11s — eleven-a-side</option>
            <option value="sevens">7s — Blood Bowl Sevens</option>
          </select>
        </label>
        <label className="text-sm">
          <span className="block text-muted">Roster</span>
          <select
            name="team"
            defaultValue={selectedTeam?.name ?? ""}
            className="mt-1 rounded border border-line bg-surface px-3 py-2"
          >
            <option value="">Choose a team…</option>
            {teamNames.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
            {customNames.length > 0 && (
              <optgroup label="Custom rosters">
                {customNames.map((n) => (
                  <option key={`c-${n}`} value={n}>
                    {n}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        <button className="rounded border border-line px-3 py-2 text-sm hover:border-gold hover:text-gold">
          Load roster
        </button>
      </Form>

      {selectedTeam && (
        <Form method="post" className="space-y-5">
          <input type="hidden" name="team" value={selectedTeam.name} />
          <input type="hidden" name="style" value={style} />

          <label className="block text-sm">
            <span className="block text-muted">League</span>
            <select
              name="leagueId"
              defaultValue={defaultLeagueId}
              className="mt-1 w-full max-w-sm rounded border border-line bg-surface px-3 py-2"
            >
              <option value="">No league — just a team for now</option>
              {joinable.map((l) => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </select>
          </label>

          {style === "sevens" && (
            <p className="rounded border border-line bg-surface-2 p-3 text-xs text-muted">
              <strong className="text-parchment">Sevens rules:</strong>{" "}
              {ruleset.minPlayers}–{ruleset.maxPlayers} players, at most{" "}
              {ruleset.maxNonLinemen} specialists (anyone who is not a Lineman),
              and up to {ruleset.maxRerolls} re-rolls at a flat{" "}
              <strong className="text-parchment">
                {ruleset.rerollCost!.toLocaleString()} gp
              </strong>{" "}
              each, regardless of roster — and a Sevens team can never buy more
              of them later. You start with 1 Dedicated Fan and may hold up to{" "}
              {ruleset.maxDedicatedFans} in total; each extra fan costs{" "}
              {ruleset.dedicatedFanCost.toLocaleString()} gp (draft only).
              Sevens players earn no SPP; one player gains a random skill after
              each game instead.
            </p>
          )}

          <label className="block text-sm">
            <span className="block text-muted">Team name</span>
            <div className="mt-1 flex max-w-sm items-center gap-2">
              <input
                name="displayName"
                placeholder={teamDefault}
                className="w-full rounded border border-line bg-surface px-3 py-2"
              />
              <button
                type="button"
                title="Suggest another name"
                onClick={() => setTeamNameOverride(randomName("team"))}
                className="shrink-0 rounded border border-line px-2 py-2 hover:border-gold"
              >
                🎲
              </button>
            </div>
            {/* Carries the shown default so a blank field keeps this name. */}
            <input type="hidden" name="displayName__default" value={teamDefault} />
            <span className="mt-1 block text-xs text-muted">
              Leave blank to use “{teamDefault}”.
            </span>
          </label>

          <div className="hidden overflow-x-auto rounded-lg border border-line sm:block">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="bg-surface-2 text-left text-xs uppercase text-muted">
                <tr>
                  <th className="px-3 py-2">Position</th>
                  <th className="px-3 py-2">Max</th>
                  <th className="px-3 py-2">Cost</th>
                  <th className="px-3 py-2">Qty</th>
                </tr>
              </thead>
              <tbody>
                {selectedTeam.players.map((p) => (
                  <tr key={p.name} className="border-t border-line">
                    <td className="px-3 py-2">
                      {/* The roster's own name and nothing else. A Skaven coach
                          hires a Gutter Runner and a Rat Ogre; "Runner" and
                          "Big Guy" are the rules engine's categories, not what
                          anybody calls these players. */}
                      <div className="font-medium">{p.name}</div>
                    </td>
                    <td className="px-3 py-2">{p.qty_max}</td>
                    <td className="px-3 py-2">{p.cost.toLocaleString()}</td>
                    <td className="px-3 py-2">
                      <input
                        type="number"
                        min={0}
                        max={p.qty_max}
                        name={`count:${p.name}`}
                        value={counts[p.name] ?? 0}
                        onChange={(e) =>
                          setCounts((c) => ({
                            ...c,
                            [p.name]: Number(e.target.value),
                          }))
                        }
                        className="w-16 rounded border border-line bg-surface px-2 py-1"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile: the table's Qty column sits off-screen at phone widths,
              so the positions are stacked instead — name and cost on the
              left, a stepper on the right, always visible. Same inputs, same
              state, same POST names as the table above. */}
          <div className="divide-y divide-line rounded-lg border border-line sm:hidden">
            {selectedTeam.players.map((p) => (
              <div key={p.name} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{p.name}</div>
                  <div className="text-xs text-muted">
                    {p.cost.toLocaleString()} gp · max {p.qty_max}
                    {isLineman(p) ? (
                      ""
                    ) : (
                      <span className="text-gold"> · specialist</span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label={`One fewer ${p.name}`}
                    onClick={() =>
                      setCounts((c) => ({
                        ...c,
                        [p.name]: Math.max(0, (c[p.name] ?? 0) - 1),
                      }))
                    }
                    className="h-9 w-9 shrink-0 rounded border border-line text-lg leading-none hover:border-gold"
                  >
                    −
                  </button>
                  <input
                    type="number"
                    min={0}
                    max={p.qty_max}
                    name={`count:${p.name}`}
                    value={counts[p.name] ?? 0}
                    onChange={(e) =>
                      setCounts((c) => ({
                        ...c,
                        [p.name]: Number(e.target.value),
                      }))
                    }
                    className="w-14 rounded border border-line bg-surface px-1 py-1.5 text-center"
                  />
                  <button
                    type="button"
                    aria-label={`One more ${p.name}`}
                    onClick={() =>
                      setCounts((c) => ({
                        ...c,
                        [p.name]: Math.min(p.qty_max, (c[p.name] ?? 0) + 1),
                      }))
                    }
                    className="h-9 w-9 shrink-0 rounded border border-line text-lg leading-none hover:border-gold"
                  >
                    +
                  </button>
                </div>
              </div>
            ))}
          </div>

          {rostered.length > 0 && (
            <div className="space-y-2">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">
                Name your players
              </h2>
              <div className="grid gap-2 sm:grid-cols-2">
                {rostered.map((r) => (
                  <div
                    key={`${r.posName}:${r.idx}`}
                    className="flex items-center gap-2 text-sm"
                  >
                    <span className="w-28 shrink-0 truncate text-xs text-muted">
                      {r.posName}
                    </span>
                    <input
                      name={`pname:${r.posName}:${r.idx}`}
                      placeholder={r.def}
                      className="w-full rounded border border-line bg-surface px-2 py-1"
                    />
                    <input
                      type="hidden"
                      name={`pname:${r.posName}:${r.idx}__default`}
                      value={r.def}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          <fieldset className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {(["rerolls", "assistantCoaches", "cheerleaders"] as const).map(
              (k) => (
                <label key={k} className="text-sm">
                  <span className="block capitalize text-muted">
                    {k === "assistantCoaches" ? "Coaches" : k}
                  </span>
                  <input
                    type="number"
                    min={0}
                    name={k}
                    value={equip[k]}
                    onChange={(e) =>
                      setEquip((s) => ({ ...s, [k]: Number(e.target.value) }))
                    }
                    className="mt-1 w-full rounded border border-line bg-surface px-2 py-1"
                  />
                </label>
              ),
            )}
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="apothecary"
                checked={equip.apothecary}
                onChange={(e) =>
                  setEquip((s) => ({ ...s, apothecary: e.target.checked }))
                }
              />
              Apothecary
            </label>
          </fieldset>

          <div className="max-w-xs">
            <DedicatedFansInput
              name="dedicatedFans"
              value={equip.dedicatedFans}
              max={ruleset.maxDedicatedFans}
              costPerFan={ruleset.dedicatedFanCost}
              onChange={(v) => setEquip((s) => ({ ...s, dedicatedFans: v }))}
            />
          </div>

          {preview && (
            <div
              className={`rounded-lg border p-4 text-sm ${
                preview.ok
                  ? "border-emerald-700/50 bg-emerald-950/30"
                  : "border-blood/50 bg-blood/10"
              }`}
            >
              <div className="flex flex-wrap gap-x-6 gap-y-1">
                <span>
                  Players: <strong>{preview.playerCount}</strong>
                </span>
                {/* The roster names no longer say which positions are Linemen,
                    so the cap is counted for the coach rather than left to be
                    discovered by tripping over it. */}
                {ruleset.maxNonLinemen !== null && (
                  <span
                    className={
                      specialists > ruleset.maxNonLinemen ? "text-blood-bright" : ""
                    }
                  >
                    Specialists:{" "}
                    <strong>
                      {specialists} / {ruleset.maxNonLinemen}
                    </strong>
                  </span>
                )}
                <span>
                  Spent:{" "}
                  <strong>{preview.cost.toLocaleString()} gp</strong>
                </span>
                <span>
                  Treasury:{" "}
                  <strong>{preview.treasury.toLocaleString()} gp</strong>
                </span>
                <span className={preview.ok ? "text-emerald-400" : "text-blood-bright"}>
                  {preview.ok ? "Legal draft" : "Not legal yet"}
                </span>
              </div>
              {preview.errors.length > 0 && (
                <ul className="mt-2 list-disc pl-5 text-muted">
                  {preview.errors.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {actionData?.errors && actionData.errors.length > 0 && (
            <ul className="list-disc rounded border border-blood/50 bg-blood/10 p-4 pl-8 text-sm text-blood-bright">
              {actionData.errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          )}

          <div className="flex gap-3">
            <button
              className="rounded bg-blood px-4 py-2 font-medium text-paper hover:bg-blood-bright disabled:opacity-50"
              disabled={preview ? !preview.ok : false}
            >
              Create team
            </button>
            <Link
              to="/"
              className="rounded border border-line px-4 py-2 hover:border-gold hover:text-gold"
            >
              Cancel
            </Link>
          </div>
        </Form>
      )}
    </div>
  );
}
