import { Link } from "react-router";

import type { Route } from "./+types/home";
import { listTeamNames } from "~/data/schema.ts";

export function meta(_: Route.MetaArgs) {
  return [
    { title: "Bloodcobbler — Blood Bowl 2025 League Manager" },
    {
      name: "description",
      content:
        "Build rosters, run game night, and organise Blood Bowl 2025 leagues and tournaments.",
    },
  ];
}

export function loader() {
  return { teamCount: listTeamNames().length };
}

export default function Home({ loaderData }: Route.ComponentProps) {
  return (
    <div className="space-y-8">
      <section className="rounded-lg border border-line bg-surface p-8">
        <h1 className="text-3xl font-bold text-blood-bright">Bloodcobbler</h1>
        <p className="mt-2 max-w-2xl text-parchment/90">
          A Blood Bowl 2025 league &amp; tournament manager for our tabletop
          community. Build rosters, track game night, spend SPP to advance
          players, and run leagues, tournaments, and exhibition play — sign in
          with Discord.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link
            to="/rosters"
            className="rounded bg-blood px-4 py-2 font-medium text-parchment hover:bg-blood-bright"
          >
            Browse {loaderData.teamCount} teams
          </Link>
          <Link
            to="/login"
            className="rounded border border-line px-4 py-2 font-medium hover:border-gold hover:text-gold"
          >
            Sign in
          </Link>
        </div>
      </section>

      <section className="grid gap-4 sm:grid-cols-3">
        {[
          {
            title: "Rules-accurate bookkeeping",
            body: "SPP, spend-to-advance, characteristic caps, injuries, and Team Value — computed by a tested BB2025 engine.",
          },
          {
            title: "Three formats",
            body: "League (developing teams), Tournament (TV-capped frozen rosters), and Exhibition — at launch.",
          },
          {
            title: "Confirm-to-commit results",
            body: "Coaches file results, opponents confirm; only then do rosters change. Commissioners can override.",
          },
        ].map((f) => (
          <div
            key={f.title}
            className="rounded-lg border border-line bg-surface p-5"
          >
            <h2 className="font-semibold text-gold">{f.title}</h2>
            <p className="mt-1 text-sm text-muted">{f.body}</p>
          </div>
        ))}
      </section>
    </div>
  );
}
