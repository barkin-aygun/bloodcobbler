/**
 * Register an already-developed team into the eternal league.
 *
 * The counterpart to /teams/new: rather than spending a 1M draft budget, a coach
 * declares the squad they already play — positions, earned skills and stat
 * increases, niggles, staff and treasury — and the league records the CTV that
 * falls out of it. There is no budget to be over, because the advancements were
 * earned rather than bought; CTV is what teams are compared by instead.
 */
import { useMemo, useState } from "react";
import { Form, Link, redirect } from "react-router";
import { z } from "zod";

import type { Route } from "./+types/team-register";
import { listTeamNames } from "~/data/schema.ts";
import { toEngineTeamDef } from "~/lib/rosters.ts";
import { availableSkills } from "~/lib/skills.ts";
import {
  buildRegistration,
  startingTreasury,
  type DeclaredPlayer,
} from "~/lib/registration.ts";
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
import { isEnabled } from "~/lib/flags.ts";
import { flagOverrides } from "~/lib/flags.server.ts";
import { customRosterNames, resolveTeamDef } from "~/lib/roster-provider.server.ts";
import { nextPlayerNumber } from "~/lib/players.ts";
import {
  countSpecialists,
  rulesetFor,
  toTeamStyle,
  type AdvancementType,
  type Characteristic,
} from "~/lib/rules/index.ts";

export function meta(_: Route.MetaArgs) {
  return [{ title: "Register a team — BB Leagues" }];
}

const ADV_TYPES: { key: AdvancementType; label: string }[] = [
  { key: "random_primary", label: "Random primary" },
  { key: "chosen_primary", label: "Chosen primary" },
  { key: "random_secondary", label: "Random secondary" },
  { key: "chosen_secondary", label: "Chosen secondary" },
  { key: "characteristic", label: "Characteristic" },
];
const CHARACTERISTICS: Characteristic[] = ["MA", "ST", "AG", "PA", "AV"];

/** The declared-squad payload, posted as one JSON field (it is nested data). */
const SquadSchema = z.array(
  z.object({
    positionName: z.string().min(1),
    name: z.string().optional(),
    number: z.number().int().min(0).max(99).nullish(),
    advancements: z
      .array(
        z.object({
          type: z.enum([
            "random_primary",
            "chosen_primary",
            "random_secondary",
            "chosen_secondary",
            "characteristic",
          ]),
          value: z.string().min(1),
        }),
      )
      .default([]),
    bankedSpp: z.number().int().min(0).default(0),
    niggling: z.number().int().min(0).default(0),
    missingGames: z.number().int().min(0).default(0),
  }),
);

/** A position plus the skills it may legally have advanced into. */
export interface PositionOption {
  name: string;
  cost: number;
  qtyMax: number;
  startingSkills: string[];
  primarySkills: string[];
  secondarySkills: string[];
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  await requireUser(request, env);
  const db = getDb(env);
  const url = new URL(request.url);
  const teamName = url.searchParams.get("team");
  // Registration has no budget, but the game still decides the roster limits
  // the squad is checked against and the prices its CTV is totted up at. The
  // coach picks it; it defaults to the league the coach came from.
  const hostLeague = await preferredLeague(db, request);
  const style = toTeamStyle(url.searchParams.get("style") ?? hostLeague?.style);
  const ruleset = rulesetFor(style);
  const joinable = await leaguesForStyle(db, style);

  const rosterCmsOn = isEnabled(
    "rosterCms",
    env as unknown as Record<string, unknown>,
    await flagOverrides(db),
  );
  const customNames = rosterCmsOn ? await customRosterNames(db) : [];
  const def = teamName ? await resolveTeamDef(db, teamName) : null;

  const positions: PositionOption[] =
    def?.players.map((p) => ({
      name: p.name,
      cost: p.cost,
      qtyMax: p.qty_max,
      startingSkills: p.skills,
      primarySkills: availableSkills(
        { primary: p.primary, secondary: p.secondary, owned: p.skills },
        "primary",
      ),
      secondarySkills: availableSkills(
        { primary: p.primary, secondary: p.secondary, owned: p.skills },
        "secondary",
      ),
    })) ?? [];

  return {
    teamNames: listTeamNames(),
    customNames,
    selectedTeam: def ? toEngineTeamDef(def) : null,
    positions,
    style,
    ruleset,
    joinable: joinable.map((l) => ({ id: l.id, name: l.name })),
    defaultLeagueId: hostLeague?.style === style ? hostLeague.id : "",
    // Carried through the GET form on the page, so switching the game does not
    // drop the league the coach came from.
    leagueSlug: hostLeague?.slug ?? "",
    teamDefaultName: randomName("team"),
    playerNameDefaults: randomNames("player", 16),
  };
}

export async function action({ request, context }: Route.ActionArgs) {
  const env = context.cloudflare.env;
  const user = await requireUser(request, env);
  const db = getDb(env);
  const form = await request.formData();

  const displayName = String(form.get("displayName") ?? "").trim();
  const style = toTeamStyle(form.get("style"));
  // A squad may be registered without joining any league; when it does join
  // one, the games must match.
  const { league, error: leagueError } = await resolveJoinableLeague(
    db,
    String(form.get("leagueId") ?? "") || null,
    style,
  );
  if (leagueError) return { errors: [leagueError], ok: false };
  const teamDef = await resolveTeamDef(db, String(form.get("team") ?? ""));
  if (!teamDef) return { errors: ["Pick a roster to register."], ok: false };
  if (!displayName) return { errors: ["Give your team a name."], ok: false };

  let squad: DeclaredPlayer[];
  try {
    squad = SquadSchema.parse(JSON.parse(String(form.get("squad") ?? "[]")));
  } catch {
    return { errors: ["Could not read the squad — please re-check the form."], ok: false };
  }

  const equipment = {
    rerolls: Number(form.get("rerolls") ?? 0),
    assistantCoaches: Number(form.get("assistantCoaches") ?? 0),
    cheerleaders: Number(form.get("cheerleaders") ?? 0),
    apothecary: form.get("apothecary") === "on",
  };

  // Skill legality is checked against the position's own primary/secondary
  // categories, so a registered team cannot declare skills it could not earn.
  const skillsFor = (positionName: string, tier: "primary" | "secondary") => {
    const pos = teamDef.players.find(
      (p) => p.name === positionName || p.position === positionName,
    );
    if (!pos) return [];
    return availableSkills(
      { primary: pos.primary, secondary: pos.secondary, owned: pos.skills },
      tier,
    );
  };

  // Authoritative server-side validation — the client preview is only a preview.
  const result = buildRegistration(
    toEngineTeamDef(teamDef),
    {
      players: squad,
      equipment,
      treasury: Number(form.get("treasury") ?? 0),
      dedicatedFans: Number(form.get("dedicatedFans") ?? 1),
      style,
    },
    { skillsFor },
  );
  if (!result.ok) return { errors: result.errors, ok: false };

  const inserted = await db
    .insert(teams)
    .values({
      ownerId: user.id,
      teamDefName: teamDef.name,
      displayName,
      mode: "league",
      style,
      competitionId: league?.id ?? null,
      treasury: Number(form.get("treasury") ?? 0),
      rerolls: equipment.rerolls,
      assistantCoaches: equipment.assistantCoaches,
      cheerleaders: equipment.cheerleaders,
      apothecary: equipment.apothecary,
      dedicatedFans: Number(form.get("dedicatedFans") ?? 1),
      foundedCtv: result.ctv,
    })
    .returning();
  const team = inserted[0]!;

  // Split across statements: a whole squad in one INSERT exceeds D1's bound-
  // parameter cap, which is why registering an eleven-a-side team used to 500.
  const rows = result.players.map((p) => ({ teamId: team.id, ...p }));
  const groups = insertGroups(players, rows);
  if (groups.length) {
    const stmts: Stmt[] = groups.map((g) => db.insert(players).values(g));
    await db.batch(stmts as [Stmt, ...Stmt[]]);
  }

  throw redirect(`/teams/${team.id}`);
}

/** A squad row in the browser, before it is serialised into the `squad` field. */
interface Row {
  key: string;
  positionName: string;
  name: string;
  number: number;
  advancements: { type: AdvancementType; value: string }[];
  bankedSpp: number;
  niggling: number;
}

function kgp(n: number): string {
  return `${Math.round(n / 1000).toLocaleString()}k`;
}

export default function TeamRegister({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const {
    teamNames,
    customNames,
    selectedTeam,
    positions,
    style,
    ruleset,
    joinable,
    defaultLeagueId,
    leagueSlug,
    teamDefaultName,
    playerNameDefaults,
  } = loaderData;
  const [rows, setRows] = useState<Row[]>([]);
  const [equip, setEquip] = useState({
    rerolls: 0,
    assistantCoaches: 0,
    cheerleaders: 0,
    apothecary: false,
  });
  // Null until the coach types a treasury of their own; a fresh squad shows
  // what drafting it would have left in the bank (see startingTreasury).
  const [typedTreasury, setTypedTreasury] = useState<number | null>(null);
  const [dedicatedFans, setDedicatedFans] = useState(1);
  const [seq, setSeq] = useState(0);

  const posByName = useMemo(
    () => new Map(positions.map((p) => [p.name, p])),
    [positions],
  );

  function addRow() {
    const first = positions[0];
    if (!first) return;
    setRows((r) => [
      ...r,
      {
        key: `r${seq}`,
        positionName: first.name,
        name: playerNameDefaults[r.length % playerNameDefaults.length] ?? "",
        // Suggest the lowest free shirt; the coach can override it.
        number: nextPlayerNumber(r.map((x) => x.number)),
        advancements: [],
        bankedSpp: 0,
        niggling: 0,
      },
    ]);
    setSeq((s) => s + 1);
  }

  function patch(key: string, next: Partial<Row>) {
    setRows((r) => r.map((row) => (row.key === key ? { ...row, ...next } : row)));
  }

  /** Skills this row may still take at `tier` (position list minus ones taken). */
  function optionsFor(row: Row, tier: "primary" | "secondary", at: number): string[] {
    const pos = posByName.get(row.positionName);
    if (!pos) return [];
    const pool = tier === "primary" ? pos.primarySkills : pos.secondarySkills;
    const taken = new Set(
      row.advancements
        .filter((a, i) => i !== at && a.type !== "characteristic")
        .map((a) => a.value),
    );
    return pool.filter((s) => !taken.has(s));
  }

  // The same pure function the server will re-run authoritatively on submit.
  const preview = useMemo(() => {
    if (!selectedTeam) return null;
    return buildRegistration(selectedTeam, {
      players: rows.map((r) => ({
        positionName: r.positionName,
        name: r.name,
        number: r.number,
        advancements: r.advancements,
        bankedSpp: r.bankedSpp,
        niggling: r.niggling,
      })),
      equipment: equip,
      // Whatever the coach typed, or zero — the suggestion below is derived
      // FROM this result, so it cannot also be an input to it.
      treasury: typedTreasury ?? 0,
      dedicatedFans,
      style,
    });
  }, [selectedTeam, rows, equip, typedTreasury, dedicatedFans, style]);

  // A squad that has earned nothing is a fresh draft that came through the
  // wrong door: show what drafting it would have banked. One that has earned
  // something gets no suggestion — see startingTreasury.
  const suggestedTreasury = useMemo(
    () => (preview && rows.length > 0 ? startingTreasury(preview, style) : null),
    [preview, rows.length, style],
  );
  const treasury = typedTreasury ?? suggestedTreasury ?? 0;

  const specialists = useMemo(
    () =>
      selectedTeam
        ? countSpecialists(
            selectedTeam.players,
            (p) => rows.filter((r) => r.positionName === p.name).length,
          )
        : 0,
    [selectedTeam, rows],
  );

  const squadJson = JSON.stringify(
    rows.map((r) => ({
      positionName: r.positionName,
      name: r.name,
      number: r.number,
      advancements: r.advancements,
      bankedSpp: r.bankedSpp,
      niggling: r.niggling,
      missingGames: 0,
    })),
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-blood-bright">Register a team</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Already have a squad with a career behind it? Declare it as it stands —
          skills, stat increases, niggles and all. There is no budget to keep to;
          the league compares teams by the CTV your squad works out to.{" "}
          <Link to="/teams/new" className="text-gold hover:underline">
            Starting fresh instead?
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
        <Form method="post" className="space-y-6">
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
              <strong className="text-parchment">Sevens squad:</strong>{" "}
              {ruleset.minPlayers}–{ruleset.maxPlayers} players, at most{" "}
              {ruleset.maxNonLinemen} specialists (anyone who is not a Lineman).
              Re-rolls and staff are
              valued at Sevens prices, so the CTV below is what this squad is
              worth in a Sevens league.
            </p>
          )}
          <input type="hidden" name="squad" value={squadJson} />

          <label className="block text-sm">
            <span className="block text-muted">Team name</span>
            <input
              name="displayName"
              defaultValue={teamDefaultName}
              className="mt-1 w-full max-w-sm rounded border border-line bg-surface px-3 py-2"
            />
          </label>

          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">
                Squad ({rows.length})
              </h2>
              <button
                type="button"
                onClick={addRow}
                className="rounded border border-line px-3 py-1 text-xs hover:border-gold hover:text-gold"
              >
                + Add player
              </button>
            </div>

            {rows.length === 0 && (
              <p className="text-sm text-muted">
                No players yet — add at least 11.
              </p>
            )}

            <div className="space-y-3">
              {rows.map((row, i) => {
                const pos = posByName.get(row.positionName);
                return (
                  <div
                    key={row.key}
                    className="rounded-lg border border-line bg-surface p-3"
                  >
                    <div className="flex flex-wrap items-end gap-3">
                      <span className="w-4 text-xs text-muted">{i + 1}</span>
                      <label className="text-sm">
                        <span className="block text-xs text-muted">No.</span>
                        <input
                          type="number"
                          min={0}
                          max={99}
                          value={row.number}
                          onChange={(e) =>
                            patch(row.key, { number: Number(e.target.value) })
                          }
                          className="mt-1 w-16 rounded border border-line bg-surface-2 px-2 py-1"
                        />
                      </label>
                      <label className="text-sm">
                        <span className="block text-xs text-muted">Position</span>
                        <select
                          value={row.positionName}
                          onChange={(e) =>
                            patch(row.key, {
                              positionName: e.target.value,
                              advancements: [],
                            })
                          }
                          className="mt-1 rounded border border-line bg-surface-2 px-2 py-1"
                        >
                          {/* The roster's own name and nothing else: a Skaven
                              squad is declared with Gutter Runners and a Rat
                              Ogre, not a "Runner" and a "Big Guy". */}
                          {positions.map((p) => (
                            <option key={p.name} value={p.name}>
                              {p.name} · {kgp(p.cost)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="text-sm">
                        <span className="block text-xs text-muted">Name</span>
                        <input
                          value={row.name}
                          onChange={(e) => patch(row.key, { name: e.target.value })}
                          className="mt-1 rounded border border-line bg-surface-2 px-2 py-1"
                        />
                      </label>
                      <label className="text-sm">
                        <span className="block text-xs text-muted">Unspent SPP</span>
                        <input
                          type="number"
                          min={0}
                          value={row.bankedSpp}
                          onChange={(e) =>
                            patch(row.key, { bankedSpp: Number(e.target.value) })
                          }
                          className="mt-1 w-24 rounded border border-line bg-surface-2 px-2 py-1"
                        />
                      </label>
                      <label className="text-sm">
                        <span className="block text-xs text-muted">Niggles</span>
                        <input
                          type="number"
                          min={0}
                          value={row.niggling}
                          onChange={(e) =>
                            patch(row.key, { niggling: Number(e.target.value) })
                          }
                          className="mt-1 w-20 rounded border border-line bg-surface-2 px-2 py-1"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          setRows((r) => r.filter((x) => x.key !== row.key))
                        }
                        className="ml-auto rounded border border-line px-2 py-1 text-xs text-muted hover:border-blood hover:text-blood-bright"
                      >
                        Remove
                      </button>
                    </div>

                    {pos && pos.startingSkills.length > 0 && (
                      <p className="mt-2 text-xs text-muted">
                        Starts with: {pos.startingSkills.join(", ")}
                      </p>
                    )}

                    <div className="mt-3 space-y-2">
                      {row.advancements.map((adv, ai) => {
                        const isChar = adv.type === "characteristic";
                        const tier =
                          adv.type === "random_secondary" ||
                          adv.type === "chosen_secondary"
                            ? "secondary"
                            : "primary";
                        const opts = optionsFor(row, tier, ai);
                        return (
                          <div key={ai} className="flex flex-wrap items-center gap-2">
                            <span className="text-xs text-muted">#{ai + 1}</span>
                            <select
                              value={adv.type}
                              onChange={(e) => {
                                const next = [...row.advancements];
                                const type = e.target.value as AdvancementType;
                                next[ai] = { type, value: "" };
                                patch(row.key, { advancements: next });
                              }}
                              className="rounded border border-line bg-surface-2 px-2 py-1 text-sm"
                            >
                              {ADV_TYPES.map((t) => (
                                <option key={t.key} value={t.key}>
                                  {t.label}
                                </option>
                              ))}
                            </select>
                            <select
                              value={adv.value}
                              onChange={(e) => {
                                const next = [...row.advancements];
                                next[ai] = { ...adv, value: e.target.value };
                                patch(row.key, { advancements: next });
                              }}
                              className="rounded border border-line bg-surface-2 px-2 py-1 text-sm"
                            >
                              <option value="">Choose…</option>
                              {(isChar ? CHARACTERISTICS : opts).map((v) => (
                                <option key={v} value={v}>
                                  {isChar ? `+1 ${v}` : v}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() =>
                                patch(row.key, {
                                  advancements: row.advancements.filter(
                                    (_, x) => x !== ai,
                                  ),
                                })
                              }
                              className="text-xs text-muted hover:text-blood-bright"
                            >
                              ✕
                            </button>
                          </div>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() =>
                          patch(row.key, {
                            advancements: [
                              ...row.advancements,
                              { type: "random_primary", value: "" },
                            ],
                          })
                        }
                        className="text-xs text-gold hover:underline"
                      >
                        + Add advancement
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <fieldset className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {(["rerolls", "assistantCoaches", "cheerleaders"] as const).map((k) => (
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
            ))}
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
            <label className="text-sm">
              <span className="block text-muted">Treasury (gp)</span>
              <input
                type="number"
                min={0}
                step={1000}
                name="treasury"
                value={treasury}
                onChange={(e) => setTypedTreasury(Number(e.target.value))}
                className="mt-1 w-full rounded border border-line bg-surface px-2 py-1"
              />
              {rows.length > 0 && (
                <span className="mt-1 block text-xs text-muted">
                  {suggestedTreasury === null ? (
                    <>No budget applies to a squad that has already earned its advancements.</>
                  ) : (
                    <>
                      {ruleset.label} teams draft with{" "}
                      {ruleset.draftBudget.toLocaleString()} gp. This squad has
                      earned nothing yet, so the{" "}
                      {suggestedTreasury.toLocaleString()} gp left over starts
                      in its bank.
                    </>
                  )}
                </span>
              )}
            </label>
            <label className="text-sm">
              <span className="block text-muted">Dedicated Fans</span>
              <input
                type="number"
                min={1}
                max={6}
                name="dedicatedFans"
                value={dedicatedFans}
                onChange={(e) => setDedicatedFans(Number(e.target.value))}
                className="mt-1 w-full rounded border border-line bg-surface px-2 py-1"
              />
            </label>
          </fieldset>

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
                  Players: <strong>{preview.players.length}</strong>
                </span>
                {/* The picker shows the roster's own names, which do not say
                    which position is the Lineman, so the cap is counted here. */}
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
                  CTV: <strong>{kgp(preview.ctv)}</strong>
                </span>
                <span>
                  Career SPP: <strong>{preview.totalSpp}</strong>
                </span>
                <span>
                  Unspent SPP: <strong>{preview.bankedSpp}</strong>
                </span>
                <span className={preview.ok ? "text-emerald-400" : "text-blood-bright"}>
                  {preview.ok ? "Ready to register" : "Not legal yet"}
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
              disabled={preview ? !preview.ok : true}
            >
              Register team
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
