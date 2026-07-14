import { Link } from "react-router";

import type { Route } from "./+types/home";
import { Banner } from "~/components/banner.tsx";
import { getOptionalAuthContext } from "~/lib/authz/guards.server.ts";
import { getDb } from "~/lib/db/index.ts";
import { competitions, matches, players, teams } from "~/lib/db/schema.ts";
import { computeCtv } from "~/lib/teams.ts";
import {
  computeStandings,
  standingForTeam,
  totalPlayed,
} from "~/lib/standings.ts";

export function meta(_: Route.MetaArgs) {
  return [
    { title: "Bloodcobbler — Blood Bowl 2025 League Manager" },
    {
      name: "description",
      content:
        "Leagues and tournaments for our Blood Bowl 2025 community. Sign in to manage your teams.",
    },
  ];
}

const TYPE_LABEL: Record<string, string> = {
  league: "League",
  tournament: "Tournament",
  exhibition: "Exhibition",
};

function gp(n: number): string {
  return `${n.toLocaleString()} gp`;
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  const auth = await getOptionalAuthContext(request, env);

  // Fetch once and shape in memory (community-scale data volumes).
  const [allComps, allTeams, allPlayers, allMatches] = await Promise.all([
    db.select().from(competitions),
    db.select().from(teams),
    db
      .select({
        teamId: players.teamId,
        baseCost: players.baseCost,
        advancements: players.advancements,
      })
      .from(players),
    db
      .select({
        competitionId: matches.competitionId,
        homeTeamId: matches.homeTeamId,
        awayTeamId: matches.awayTeamId,
        homeScore: matches.homeScore,
        awayScore: matches.awayScore,
        state: matches.state,
      })
      .from(matches),
  ]);

  const compName = new Map(allComps.map((c) => [c.id, c.name]));

  const ctvOf = (
    teamId: string,
    teamDefName: string,
    equip: {
      rerolls: number;
      assistantCoaches: number;
      cheerleaders: number;
      apothecary: boolean;
    },
  ) => {
    const valued = allPlayers
      .filter((p) => p.teamId === teamId)
      .map((p) => ({ baseCost: p.baseCost, advancements: p.advancements }));
    return computeCtv({ teamDefName, ...equip }, valued);
  };

  // Public: all leagues & tournaments.
  const allCompetitions = allComps.map((c) => ({
    id: c.id,
    name: c.name,
    type: c.type,
    teamCount: allTeams.filter((t) => t.competitionId === c.id).length,
  }));

  if (!auth) {
    return { user: null, myTeams: [], myTournaments: [], allCompetitions };
  }

  const userId = auth.user.id;

  const myTeams = allTeams
    .filter((t) => t.ownerId === userId)
    .map((t) => ({
      id: t.id,
      displayName: t.displayName,
      ctv: ctvOf(t.id, t.teamDefName, {
        rerolls: t.rerolls,
        assistantCoaches: t.assistantCoaches,
        cheerleaders: t.cheerleaders,
        apothecary: t.apothecary,
      }),
      competitionName: t.competitionId
        ? compName.get(t.competitionId) ?? null
        : null,
    }));

  // My Tournaments: competitions the user has a team in, and/or commissions.
  const enteredCompIds = new Set(
    allTeams
      .filter((t) => t.ownerId === userId && t.competitionId)
      .map((t) => t.competitionId as string),
  );
  const myCompIds = new Set<string>([
    ...enteredCompIds,
    ...auth.ctx.commissionerOf,
  ]);

  const myTournaments = allComps
    .filter((c) => myCompIds.has(c.id))
    .map((c) => {
      const compTeamIds = allTeams
        .filter((t) => t.competitionId === c.id)
        .map((t) => t.id);
      const compMatches = allMatches.filter((m) => m.competitionId === c.id);
      const standings = computeStandings(compTeamIds, compMatches);
      const myTeam = allTeams.find(
        (t) => t.competitionId === c.id && t.ownerId === userId,
      );
      const row = myTeam ? standingForTeam(standings, myTeam.id) : undefined;
      const hasGames = totalPlayed(standings) > 0;
      const standing =
        hasGames && row
          ? `#${row.rank} · ${row.won}-${row.drawn}-${row.lost}`
          : "—";
      return { id: c.id, name: c.name, type: c.type, standing };
    });

  return {
    user: { handle: auth.user.handle },
    myTeams,
    myTournaments,
    allCompetitions,
  };
}

function SectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted">
      {children}
    </h2>
  );
}

export default function Home({ loaderData }: Route.ComponentProps) {
  const { user, myTeams, myTournaments, allCompetitions } = loaderData;

  return (
    <div className="space-y-12">
      {!user && (
        <section className="rounded-lg border border-line bg-surface px-6 py-5">
          <h1 className="text-xl font-bold text-blood-bright">Bloodcobbler</h1>
          <p className="mt-1 text-sm text-muted">
            Leagues &amp; tournaments for our Blood Bowl 2025 community. Sign in
            to build and manage your teams.
          </p>
          <Link
            to="/login"
            className="mt-4 inline-block rounded bg-blood px-4 py-2 text-sm font-medium text-parchment hover:bg-blood-bright"
          >
            Sign in
          </Link>
        </section>
      )}

      {user && (
        <section>
          <div className="mb-3 flex items-center justify-between">
            <SectionHeading>My Teams</SectionHeading>
            <Link to="/teams/new" className="text-xs text-gold hover:underline">
              + New team
            </Link>
          </div>
          {myTeams.length === 0 ? (
            <p className="text-sm text-muted">
              You have no teams yet.{" "}
              <Link to="/teams/new" className="text-gold hover:underline">
                Create your first team
              </Link>
              .
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {myTeams.map((t) => (
                <Banner
                  key={t.id}
                  to={`/teams/${t.id}`}
                  name={t.displayName}
                  meta={t.competitionName ?? "Free agent"}
                  stat={{ label: "CTV", value: gp(t.ctv) }}
                />
              ))}
            </div>
          )}
        </section>
      )}

      {user && (
        <section>
          <SectionHeading>My Tournaments</SectionHeading>
          {myTournaments.length === 0 ? (
            <p className="text-sm text-muted">
              You are not in any leagues or tournaments yet.
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {myTournaments.map((c) => (
                <Banner
                  key={c.id}
                  to={`/competitions/${c.id}`}
                  name={c.name}
                  meta={TYPE_LABEL[c.type] ?? c.type}
                  stat={{ label: "Standing", value: c.standing }}
                />
              ))}
            </div>
          )}
        </section>
      )}

      <section>
        <SectionHeading>All Leagues &amp; Tournaments</SectionHeading>
        {allCompetitions.length === 0 ? (
          <p className="text-sm text-muted">No leagues or tournaments yet.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {allCompetitions.map((c) => (
              <Banner
                key={c.id}
                to={`/competitions/${c.id}`}
                name={c.name}
                meta={TYPE_LABEL[c.type] ?? c.type}
                stat={{ label: "Teams", value: String(c.teamCount) }}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
