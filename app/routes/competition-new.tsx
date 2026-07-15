import { useState } from "react";
import { Form, redirect } from "react-router";

import type { Route } from "./+types/competition-new";
import { requireUser } from "~/lib/authz/guards.server.ts";
import { getDb } from "~/lib/db/index.ts";
import {
  competitions,
  competitionCommissioners,
  type CompetitionType,
} from "~/lib/db/schema.ts";
import { randomName, resolveName } from "~/lib/names.ts";
import { FORMAT_LABELS } from "~/lib/formats.ts";

export function meta(_: Route.MetaArgs) {
  return [{ title: "New competition — Bloodcobbler" }];
}

export async function loader({ request, context }: Route.LoaderArgs) {
  await requireUser(request, context.cloudflare.env);
  // Pre-pick BOTH defaults; the form shows the one matching the selected type.
  return {
    leagueDefaultName: randomName("league"),
    tournamentDefaultName: randomName("tournament"),
  };
}

const TYPES: CompetitionType[] = ["league", "tournament", "exhibition"];

export async function action({ request, context }: Route.ActionArgs) {
  const env = context.cloudflare.env;
  const user = await requireUser(request, env);
  const form = await request.formData();

  const type = String(form.get("type") ?? "") as CompetitionType;
  const format = String(form.get("format") ?? "").trim() || null;
  if (!TYPES.includes(type)) return { error: "Pick a competition type." };

  // Sticky placeholder: resolve the name against the default for the SUBMITTED
  // type (tournaments use the tournament list; leagues/exhibitions the league).
  const shownDefault =
    type === "tournament"
      ? String(form.get("name__default_tournament") ?? "")
      : String(form.get("name__default_league") ?? "");
  const name = resolveName(form.get("name") as string | null, shownDefault);
  if (!name) return { error: "Give the competition a name." };

  // Type-specific settings: TV cap for tournaments, game count for leagues.
  const settings: Record<string, unknown> = {};
  if (type === "tournament") {
    const tvCap = Number(form.get("tvCap") ?? 0);
    if (tvCap > 0) settings.tvCap = tvCap;
  }
  if (type === "league") {
    const games = Number(form.get("gameCount") ?? 0);
    if (games > 0) settings.gameCount = games;
  }

  const db = getDb(env);
  const inserted = await db
    .insert(competitions)
    .values({ name, type, format, ownerId: user.id, settings })
    .returning();
  const comp = inserted[0]!;

  // The creator becomes a commissioner of the competition they run.
  await db
    .insert(competitionCommissioners)
    .values({ competitionId: comp.id, userId: user.id })
    .onConflictDoNothing();

  throw redirect(`/competitions/${comp.id}`);
}

export default function CompetitionNew({ loaderData, actionData }: Route.ComponentProps) {
  const { leagueDefaultName, tournamentDefaultName } = loaderData;
  const [type, setType] = useState<CompetitionType>("league");
  // Tournaments use the tournament suggestion; leagues/exhibitions the league one.
  const shownDefault =
    type === "tournament" ? tournamentDefaultName : leagueDefaultName;

  return (
    <div className="mx-auto max-w-lg space-y-6">
      <h1 className="text-2xl font-bold text-blood-bright">New competition</h1>
      <Form method="post" className="space-y-4">
        <label className="block text-sm">
          <span className="block text-muted">Name</span>
          <input
            name="name"
            placeholder={shownDefault}
            className="mt-1 w-full rounded border border-line bg-surface px-3 py-2"
          />
          {/* Carry both defaults; the action picks the one for the chosen type. */}
          <input type="hidden" name="name__default_league" value={leagueDefaultName} />
          <input
            type="hidden"
            name="name__default_tournament"
            value={tournamentDefaultName}
          />
          <span className="mt-1 block text-xs text-muted">
            Leave blank to use “{shownDefault}”.
          </span>
        </label>

        <label className="block text-sm">
          <span className="block text-muted">Type</span>
          <select
            name="type"
            value={type}
            onChange={(e) => setType(e.target.value as CompetitionType)}
            className="mt-1 w-full rounded border border-line bg-surface px-3 py-2"
          >
            <option value="league">League — developing teams</option>
            <option value="tournament">
              Tournament — TV-capped, frozen rosters
            </option>
            <option value="exhibition">Exhibition</option>
          </select>
        </label>

        <label className="block text-sm">
          <span className="block text-muted">Format (label, for grouping)</span>
          <select
            name="format"
            defaultValue=""
            className="mt-1 w-full rounded border border-line bg-surface px-3 py-2"
          >
            <option value="">— none —</option>
            {FORMAT_LABELS.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </label>

        <fieldset className="grid grid-cols-2 gap-3">
          <label className="block text-sm">
            <span className="block text-muted">TV cap (tournaments, gp)</span>
            <input
              type="number"
              name="tvCap"
              min={0}
              step={10000}
              placeholder="1150000"
              className="mt-1 w-full rounded border border-line bg-surface px-3 py-2"
            />
          </label>
          <label className="block text-sm">
            <span className="block text-muted">Games (leagues)</span>
            <input
              type="number"
              name="gameCount"
              min={0}
              placeholder="8"
              className="mt-1 w-full rounded border border-line bg-surface px-3 py-2"
            />
          </label>
        </fieldset>

        {actionData?.error && (
          <p className="text-sm text-blood-bright">{actionData.error}</p>
        )}

        <button className="rounded bg-blood px-4 py-2 font-medium text-parchment hover:bg-blood-bright">
          Create competition
        </button>
      </Form>
    </div>
  );
}
